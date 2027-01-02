//! Cities: Skylines 设置文件（CGSF）编解码与 mono 字符串哈希。
//! 格式经 ColossalManaged.dll 的 SettingsFile.Serialize/Deserialize IL 逆向并经
//! 本机 gameSettings.cgs / userGameState.cgs 字节级往返实测：`CGSF` 魔数 + u16
//! 版本（<2 无效，>=4 才有 Long 字典）+ 六字典依序 Int/Bool/Float/String/
//! InputKey/Long，每字典 u32 count + count×(字符串键, 值)；字符串一律 7bit
//! 变长长度前缀 + UTF-8，InputKey 值经 op_Implicit(string) 编码，与 String 相同。

use std::fs;
use std::io;
use std::path::Path;

const MAX_FILE_BYTES: u64 = 16 * 1024 * 1024;

fn io_error(error: impl std::fmt::Display) -> String {
    format!("MOD_IO: CGSF: {error}")
}

/// mono `string.GetHashCode`：h = h*31 + c 逐字符 u32 回绕，按 i32 返回。
/// 游戏以 `name + modPath.GetHashCode() + ".enabled"` 拼接启用键，两侧必须逐位一致。
pub fn mono_string_hash(value: &str) -> i32 {
    let mut hash: u32 = 0;
    for ch in value.encode_utf16() {
        hash = hash.wrapping_mul(31).wrapping_add(ch as u32);
    }
    hash as i32
}

pub struct Document {
    pub version: u16,
    /// 字典条目按文件原序保存：游戏侧 Dictionary 的桶序必须字节级保留，
    /// 重排会破坏快照哈希与 byte-exact 往返。
    pub ints: Vec<(String, i32)>,
    pub bools: Vec<(String, bool)>,
    pub floats: Vec<(String, f32)>,
    pub strings: Vec<(String, String)>,
    pub input_keys: Vec<(String, String)>,
    pub longs: Vec<(String, i64)>,
}

impl Document {
    /// 读取 Bool 字典键值；同键多词条时取首条（游戏端同键后写覆盖，此处取首
    /// 条仅用于扫描展示，写入路径逐条遍历不受影响）。
    pub fn bool_value(&self, key: &str) -> Option<bool> {
        self.bools
            .iter()
            .find(|(name, _)| name == key)
            .map(|(_, value)| *value)
    }

    /// 设置 Bool 键值：已有条目改值，否则追加到字典尾。
    pub fn set_bool(&mut self, key: &str, value: bool) {
        match self.bools.iter_mut().find(|(name, _)| name == key) {
            Some(entry) => entry.1 = value,
            None => self.bools.push((key.to_string(), value)),
        }
    }
}

impl Default for Document {
    fn default() -> Self {
        // 现网 C:S 1.17 恒为 v4；缺失文件按 v4 建档。
        Document {
            version: 4,
            ints: Vec::new(),
            bools: Vec::new(),
            floats: Vec::new(),
            strings: Vec::new(),
            input_keys: Vec::new(),
            longs: Vec::new(),
        }
    }
}

struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, count: usize) -> Result<&'a [u8], String> {
        let end = self
            .pos
            .checked_add(count)
            .filter(|end| *end <= self.bytes.len())
            .ok_or_else(|| io_error("数据在读取中途结束"))?;
        let slice = &self.bytes[self.pos..end];
        self.pos = end;
        Ok(slice)
    }
    fn u8(&mut self) -> Result<u8, String> {
        Ok(self.take(1)?[0])
    }
    fn u16(&mut self) -> Result<u16, String> {
        Ok(u16::from_le_bytes(self.take(2)?.try_into().unwrap()))
    }
    fn u32(&mut self) -> Result<u32, String> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()))
    }
    fn i32(&mut self) -> Result<i32, String> {
        Ok(i32::from_le_bytes(self.take(4)?.try_into().unwrap()))
    }
    fn i64(&mut self) -> Result<i64, String> {
        Ok(i64::from_le_bytes(self.take(8)?.try_into().unwrap()))
    }
    fn f32(&mut self) -> Result<f32, String> {
        Ok(f32::from_le_bytes(self.take(4)?.try_into().unwrap()))
    }
    /// BinaryWriter.Write(string)：7bit 变长长度 + UTF-8。
    fn string(&mut self) -> Result<String, String> {
        let mut length: usize = 0;
        let mut shift = 0;
        loop {
            let byte = self.u8()?;
            length |= ((byte & 0x7F) as usize) << shift;
            if byte & 0x80 == 0 {
                break;
            }
            shift += 7;
            if shift > 28 {
                return Err(io_error("字符串长度前缀无效"));
            }
        }
        let bytes = self.take(length)?;
        String::from_utf8(bytes.to_vec()).map_err(|_| io_error("字符串不是 UTF-8"))
    }
}

fn read_dict_ints(reader: &mut Reader, count: u32) -> Result<Vec<(String, i32)>, String> {
    (0..count)
        .map(|_| Ok((reader.string()?, reader.i32()?)))
        .collect()
}

fn read_dict_bools(reader: &mut Reader, count: u32) -> Result<Vec<(String, bool)>, String> {
    (0..count)
        .map(|_| Ok((reader.string()?, reader.u8()? != 0)))
        .collect()
}

fn read_dict_floats(reader: &mut Reader, count: u32) -> Result<Vec<(String, f32)>, String> {
    (0..count)
        .map(|_| Ok((reader.string()?, reader.f32()?)))
        .collect()
}

fn read_dict_strings(reader: &mut Reader, count: u32) -> Result<Vec<(String, String)>, String> {
    (0..count)
        .map(|_| Ok((reader.string()?, reader.string()?)))
        .collect()
}

fn read_dict_longs(reader: &mut Reader, count: u32) -> Result<Vec<(String, i64)>, String> {
    (0..count)
        .map(|_| Ok((reader.string()?, reader.i64()?)))
        .collect()
}

/// 解析完整 CGSF 文件。版本 <2、魔数不符或尾部有多余字节均报错，禁止静默截断。
pub fn parse(bytes: &[u8]) -> Result<Document, String> {
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(io_error("设置文件超过 16 MiB"));
    }
    let mut reader = Reader { bytes, pos: 0 };
    if reader.take(4)? != b"CGSF" {
        return Err(io_error("设置文件魔数不是 CGSF"));
    }
    let version = reader.u16()?;
    if version < 2 {
        return Err(io_error("设置文件版本低于 2"));
    }
    // 每字典自带 u32 count（count + entries 紧邻），不是 6 个 count 连排。
    let ints_count = reader.u32()?;
    let ints = read_dict_ints(&mut reader, ints_count)?;
    let bools_count = reader.u32()?;
    let bools = read_dict_bools(&mut reader, bools_count)?;
    let floats_count = reader.u32()?;
    let floats = read_dict_floats(&mut reader, floats_count)?;
    let strings_count = reader.u32()?;
    let strings = read_dict_strings(&mut reader, strings_count)?;
    let input_keys_count = reader.u32()?;
    let input_keys = read_dict_strings(&mut reader, input_keys_count)?;
    let longs = if version >= 4 {
        let longs_count = reader.u32()?;
        read_dict_longs(&mut reader, longs_count)?
    } else {
        Vec::new()
    };
    let document = Document {
        version,
        ints,
        bools,
        floats,
        strings,
        input_keys,
        longs,
    };
    if reader.pos != bytes.len() {
        return Err(io_error("设置文件存在未读取的尾部数据"));
    }
    Ok(document)
}

/// 同时返回解析结果和用于备份、并发校验的原始内容，首次缺失时返回空配置。
pub fn load(path: &Path) -> Result<(Document, Option<Vec<u8>>), String> {
    use std::io::Read;
    match fs::File::open(path) {
        Ok(file) => {
            let mut bytes = Vec::new();
            file.take(MAX_FILE_BYTES + 1)
                .read_to_end(&mut bytes)
                .map_err(|e| crate::domain::diagnostics::mod_error("读取设置", e))?;
            Ok((
                parse(&bytes).map_err(|e| format!("MOD_IO: [invalid] {e}"))?,
                Some(bytes),
            ))
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok((Document::default(), None)),
        Err(e) => Err(crate::domain::diagnostics::mod_error("打开设置", e)),
    }
}

struct Writer {
    bytes: Vec<u8>,
}

impl Writer {
    fn string(&mut self, value: &str) {
        let bytes = value.as_bytes();
        let mut length = bytes.len();
        loop {
            let mut byte = (length & 0x7F) as u8;
            length >>= 7;
            if length != 0 {
                byte |= 0x80;
                self.bytes.push(byte);
            } else {
                self.bytes.push(byte);
                break;
            }
        }
        self.bytes.extend_from_slice(bytes);
    }
    fn count(&mut self, value: u32) {
        self.bytes.extend_from_slice(&value.to_le_bytes());
    }
}

fn write_dict_ints(writer: &mut Writer, dict: &[(String, i32)]) {
    writer.count(dict.len() as u32);
    for (key, value) in dict.iter() {
        writer.string(key);
        writer.bytes.extend_from_slice(&value.to_le_bytes());
    }
}

fn write_dict_bools(writer: &mut Writer, dict: &[(String, bool)]) {
    writer.count(dict.len() as u32);
    for (key, value) in dict.iter() {
        writer.string(key);
        writer.bytes.push(*value as u8);
    }
}

fn write_dict_floats(writer: &mut Writer, dict: &[(String, f32)]) {
    writer.count(dict.len() as u32);
    for (key, value) in dict.iter() {
        writer.string(key);
        writer.bytes.extend_from_slice(&value.to_le_bytes());
    }
}

fn write_dict_strings(writer: &mut Writer, dict: &[(String, String)]) {
    writer.count(dict.len() as u32);
    for (key, value) in dict.iter() {
        writer.string(key);
        writer.string(value);
    }
}

fn write_dict_longs(writer: &mut Writer, dict: &[(String, i64)]) {
    writer.count(dict.len() as u32);
    for (key, value) in dict.iter() {
        writer.string(key);
        writer.bytes.extend_from_slice(&value.to_le_bytes());
    }
}

/// 按读取版本序列化；version < 4 的原始文件不写 Long 字典，其余恒为 4 布局。
pub fn serialize(document: &Document) -> Result<Vec<u8>, String> {
    if document.version < 2 {
        return Err(io_error("设置文件版本低于 2"));
    }
    let mut writer = Writer {
        bytes: b"CGSF".to_vec(),
    };
    writer
        .bytes
        .extend_from_slice(&document.version.to_le_bytes());
    write_dict_ints(&mut writer, &document.ints);
    write_dict_bools(&mut writer, &document.bools);
    write_dict_floats(&mut writer, &document.floats);
    write_dict_strings(&mut writer, &document.strings);
    write_dict_strings(&mut writer, &document.input_keys);
    if document.version >= 4 {
        write_dict_longs(&mut writer, &document.longs);
    } else if !document.longs.is_empty() {
        return Err(io_error("版本低于 4 的文件存在 Long 条目"));
    }
    Ok(writer.bytes)
}

pub fn save(path: &Path, document: &Document) -> Result<(), String> {
    let bytes = serialize(document)?;
    super::atomic_write(path, &bytes)
        .map_err(|e| crate::domain::diagnostics::mod_error("保存设置", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(version: u16) -> Document {
        Document {
            version,
            ints: vec![("sample.int".into(), -7)],
            bools: vec![
                ("UnlimitedMoney-1348932944.enabled".into(), true),
                ("pdx_acc_linked".into(), false),
            ],
            floats: vec![("sample.float".into(), 1.5)],
            strings: vec![("sample.text".into(), "值 ✓".into())],
            input_keys: vec![("sample.key".into(), "LeftShift B".into())],
            longs: vec![("sample.long".into(), i64::MIN)],
        }
    }

    #[test]
    fn round_trips_version_four() {
        let document = sample(4);
        let bytes = serialize(&document).unwrap();
        let parsed = parse(&bytes).unwrap();
        assert_eq!(parsed.version, 4);
        assert_eq!(parsed.bools, document.bools);
        assert_eq!(parsed.longs, document.longs);
        assert_eq!(
            parsed
                .strings
                .iter()
                .find(|(key, _)| key == "sample.text")
                .map(|(_, value)| value.as_str()),
            Some("值 ✓")
        );
    }

    #[test]
    fn version_three_omits_longs() {
        let mut document = sample(3);
        document.longs.clear();
        let bytes = serialize(&document).unwrap();
        let parsed = parse(&bytes).unwrap();
        assert_eq!(parsed.version, 3);
        assert!(parsed.longs.is_empty());
        assert_eq!(parsed.bools, document.bools);
    }

    #[test]
    fn rejects_bad_magic_trailing_bytes_and_low_version() {
        assert!(parse(b"XXXX\x02\x00").is_err());
        let mut bytes = serialize(&sample(4)).unwrap();
        bytes.push(0);
        assert!(parse(&bytes).is_err());
        assert!(parse(b"CGSF\x01\x00").is_err());
    }

    #[test]
    fn empty_document_round_trips() {
        let document = Document::default();
        let bytes = serialize(&document).unwrap();
        assert_eq!(bytes.len(), 4 + 2 + 6 * 4);
        assert!(parse(&bytes).unwrap().bools.is_empty());
    }

    #[test]
    fn real_file_roundtrip_when_present() {
        let path = std::env::var("LOCALAPPDATA").ok().map(|root| {
            std::path::PathBuf::from(root)
                .join("Colossal Order")
                .join("Cities_Skylines")
                .join("userGameState.cgs")
        });
        let Some(path) = path else { return };
        let Ok(bytes) = std::fs::read(&path) else {
            return;
        };
        let document = parse(&bytes).unwrap();
        let reparsed = serialize(&document).unwrap();
        assert_eq!(reparsed, bytes, "字节级往返失败");
    }

    #[test]
    fn mono_hash_matches_reference_values() {
        // 与 .NET/mono string.GetHashCode 逐位对拍（h=h*31+c，u32 回绕）。
        assert_eq!(mono_string_hash("UnlimitedMoney"), 1056573567);
        assert_eq!(mono_string_hash("HardMode"), 180315470);
        assert_eq!(mono_string_hash(""), 0);
    }
}
