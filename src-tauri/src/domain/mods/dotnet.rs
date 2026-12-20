//! 最小 .NET 程序集元数据读取：从模组 DLL 提取 IUserMod 实现的显示名与描述。
//! 只解析 PE 头、CLI 元数据根、#~ / #Strings / #US 堆与 get_Name /
//! get_Description 的方法体 IL（模式 `ldstr token; ret`），不加载程序集执行
//! 代码。模组 DLL 由玩家任意渠道安装，输入视为不可信：任何越界、缺流或行越
//! 界都返回错误，调用方降级为回退名。

use std::collections::HashMap;
use std::io::Read;
use std::path::Path;

/// IUserMod 实现的公开元数据；方法体缺 ldstr 时字段为 None。
#[derive(Debug, Default)]
pub struct UserModInfo {
    pub name: Option<String>,
    pub description: Option<String>,
}

const TYPEREF: usize = 0x01;
const TYPEDEF: usize = 0x02;
const METHODDEF: usize = 0x06;
const INTERFACEIMPL: usize = 0x09;

fn error(message: impl std::fmt::Display) -> String {
    format!("MOD_IO: 模组 DLL 解析失败：{message}")
}

/// 读取 DLL 文件并提取 IUserMod 元数据；文件超过 64 MiB 或非程序集返回错误。
pub fn read(path: &Path) -> Result<Option<UserModInfo>, String> {
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .map_err(error)?
        .take(64 * 1024 * 1024)
        .read_to_end(&mut bytes)
        .map_err(error)?;
    extract(&bytes)
}

/// 解析 DLL 字节并提取第一个 IUserMod 实现类型的 get_Name / get_Description。
pub fn extract(bytes: &[u8]) -> Result<Option<UserModInfo>, String> {
    let image = Image::parse(bytes)?;
    let tables = Tables::parse(bytes, &image)?;
    let mut info = UserModInfo::default();
    let mut found = false;
    for impl_row in &tables.interface_impls {
        if !tables.is_iuser_mod(impl_row.interface) {
            continue;
        }
        found = true;
        for method in tables.methods_for(impl_row.class) {
            let text = method_string(bytes, &image, image.user, method);
            match method.name.as_str() {
                "get_Name" => info.name = text,
                "get_Description" => info.description = text,
                _ => {}
            }
        }
    }
    Ok(found.then_some(info))
}

struct Image {
    sections: Vec<Section>,
    /// #~ 表流的文件区间。
    tables: (usize, usize),
    /// #Strings 堆的文件区间。
    strings: (usize, usize),
    /// #US 堆的文件区间。
    user: (usize, usize),
}

struct Section {
    virtual_address: u32,
    raw_offset: u32,
    raw_size: u32,
}

impl Image {
    fn parse(bytes: &[u8]) -> Result<Image, String> {
        let pe_offset = u32::from_le_bytes(
            bytes
                .get(0x3C..0x40)
                .ok_or_else(|| error("不是 PE 文件"))?
                .try_into()
                .unwrap(),
        ) as usize;
        if bytes.get(pe_offset..pe_offset + 4) != Some(&b"PE\0\0"[..]) {
            return Err(error("PE 签名缺失"));
        }
        let coff = pe_offset + 4;
        let sections_count = u16::from_le_bytes(
            bytes
                .get(coff + 2..coff + 4)
                .ok_or_else(|| error("越界"))?
                .try_into()
                .unwrap(),
        ) as usize;
        let optional_size = u16::from_le_bytes(
            bytes
                .get(coff + 16..coff + 18)
                .ok_or_else(|| error("越界"))?
                .try_into()
                .unwrap(),
        ) as usize;
        let optional = coff + 20;
        let magic = u16::from_le_bytes(
            bytes
                .get(optional..optional + 2)
                .ok_or_else(|| error("越界"))?
                .try_into()
                .unwrap(),
        );
        let data_dirs = match magic {
            0x10B => optional + 96,
            0x20B => optional + 112,
            _ => return Err(error("可选头魔数无效")),
        };
        let cli_rva = u32::from_le_bytes(
            bytes
                .get(data_dirs + 14 * 8..data_dirs + 14 * 8 + 4)
                .ok_or_else(|| error("越界"))?
                .try_into()
                .unwrap(),
        );
        let mut sections = Vec::new();
        let table = optional + optional_size;
        for index in 0..sections_count {
            let entry = table + index * 40;
            let va = u32::from_le_bytes(
                bytes
                    .get(entry + 12..entry + 16)
                    .ok_or_else(|| error("越界"))?
                    .try_into()
                    .unwrap(),
            );
            let raw = u32::from_le_bytes(
                bytes
                    .get(entry + 20..entry + 24)
                    .ok_or_else(|| error("越界"))?
                    .try_into()
                    .unwrap(),
            );
            let size = u32::from_le_bytes(
                bytes
                    .get(entry + 8..entry + 12)
                    .ok_or_else(|| error("越界"))?
                    .try_into()
                    .unwrap(),
            );
            sections.push(Section {
                virtual_address: va,
                raw_offset: raw,
                raw_size: size,
            });
        }
        let rva_to_offset = |rva: u32| -> Result<usize, String> {
            sections
                .iter()
                .find(|section| {
                    rva >= section.virtual_address
                        && rva < section.virtual_address + section.raw_size.max(1)
                })
                .map(|section| {
                    (rva - section.virtual_address) as usize + section.raw_offset as usize
                })
                .ok_or_else(|| error("RVA 越界"))
        };
        let cli = rva_to_offset(cli_rva)?;
        let meta_rva = u32::from_le_bytes(
            bytes
                .get(cli + 8..cli + 12)
                .ok_or_else(|| error("越界"))?
                .try_into()
                .unwrap(),
        );
        let meta_size = u32::from_le_bytes(
            bytes
                .get(cli + 12..cli + 16)
                .ok_or_else(|| error("越界"))?
                .try_into()
                .unwrap(),
        ) as usize;
        let meta_offset = rva_to_offset(meta_rva)?;
        let meta_end = (meta_offset + meta_size).min(bytes.len());
        if bytes.get(meta_offset..meta_offset + 4) != Some(b"BSJB".as_slice()) {
            return Err(error("元数据签名缺失"));
        }
        // BSJB 布局（ECMA-335 II.24.2.1）：Sig(4) Major(2) Minor(2) Reserved(4)
        // Length(4) Version(Length) Flags(2) Streams(2)，流头 4 字节对齐。
        let version_length = u32::from_le_bytes(
            bytes
                .get(meta_offset + 12..meta_offset + 16)
                .ok_or_else(|| error("越界"))?
                .try_into()
                .unwrap(),
        ) as usize;
        let streams_count = u16::from_le_bytes(
            bytes
                .get(meta_offset + 16 + version_length + 2..meta_offset + 16 + version_length + 4)
                .ok_or_else(|| error("越界"))?
                .try_into()
                .unwrap(),
        ) as usize;
        let mut cursor = meta_offset + 20 + version_length;
        let mut image = Image {
            sections,
            tables: (0, 0),
            strings: (0, 0),
            user: (0, 0),
        };
        for _ in 0..streams_count {
            let offset = u32::from_le_bytes(
                bytes
                    .get(cursor..cursor + 4)
                    .ok_or_else(|| error("越界"))?
                    .try_into()
                    .unwrap(),
            ) as usize;
            let size = u32::from_le_bytes(
                bytes
                    .get(cursor + 4..cursor + 8)
                    .ok_or_else(|| error("越界"))?
                    .try_into()
                    .unwrap(),
            ) as usize;
            cursor += 8;
            let name_start = cursor;
            while cursor < meta_end && bytes[cursor] != 0 {
                cursor += 1;
            }
            let name = &bytes[name_start..cursor.min(meta_end)];
            cursor += 1;
            cursor = meta_offset + (cursor - meta_offset).div_ceil(4) * 4;
            let span = (meta_offset + offset, meta_offset + offset + size);
            if span.1 > meta_end {
                return Err(error("流越界"));
            }
            match name {
                b"#~" | b"-" => image.tables = span,
                b"#Strings" => image.strings = span,
                b"#US" => image.user = span,
                _ => {}
            }
        }
        if image.tables.1 == 0 {
            return Err(error("缺少 #~ 表流"));
        }
        Ok(image)
    }

    /// PE 虚拟地址 → 文件偏移（方法体 IL 用）。
    fn rva(&self, rva: u32) -> Result<usize, String> {
        self.sections
            .iter()
            .find(|section| {
                rva >= section.virtual_address
                    && rva < section.virtual_address + section.raw_size.max(1)
            })
            .map(|section| (rva - section.virtual_address) as usize + section.raw_offset as usize)
            .ok_or_else(|| error("方法体 RVA 越界"))
    }
}

fn heap_slice(bytes: &[u8], span: (usize, usize)) -> Result<&[u8], String> {
    bytes
        .get(span.0..span.1)
        .filter(|_| span.0 <= span.1 && span.1 <= bytes.len())
        .ok_or_else(|| error("堆越界"))
}

struct Tables {
    typedefs: Vec<TypeDef>,
    typerefs: Vec<TypeDef>,
    methods: Vec<MethodDef>,
    interface_impls: Vec<InterfaceImpl>,
}

struct MethodDef {
    name: String,
    rva: u32,
}

struct TypeDef {
    name: String,
    namespace: String,
    method_list: u32,
}

struct InterfaceImpl {
    class: u32,
    /// TypeDefOrRef 编码：低 2 位 0=TypeDef 1=TypeRef 2=TypeSpec。
    interface: u32,
}

fn read_index(bytes: &[u8], offset: usize, size: usize) -> Result<u32, String> {
    let slice = bytes
        .get(offset..offset + size)
        .ok_or_else(|| error("越界"))?;
    Ok(if size == 2 {
        u16::from_le_bytes(slice.try_into().unwrap()) as u32
    } else {
        u32::from_le_bytes(slice.try_into().unwrap())
    })
}

impl Tables {
    fn parse(bytes: &[u8], image: &Image) -> Result<Tables, String> {
        let mut reader = Reader {
            bytes,
            pos: image.tables.0,
        };
        reader.skip(4)?; // Reserved
        reader.u8()?; // MajorVersion
        reader.u8()?; // MinorVersion
        let heap_sizes = reader.u8()?;
        reader.u8()?; // Reserved
                      // Valid 与 Sorted 各为 8 字节位向量（ECMA-335 II.24.2.6），覆盖 0x00–0x3F 全部表号
        let valid = reader.u64()?;
        reader.u64()?; // Sorted
        let mut counts: [u32; 64] = [0; 64];
        for (table, count) in counts.iter_mut().enumerate() {
            if valid >> table & 1 == 0 {
                continue;
            }
            *count = reader.u32()?;
        }
        let rows_start = reader.pos;
        if rows_start > image.tables.1 {
            return Err(error("表头越界"));
        }
        let present = |table: usize| valid >> table & 1 != 0;
        let simple = |table: usize| -> usize {
            if present(table) && counts[table] >= 65536 {
                4
            } else {
                2
            }
        };
        let coded = |tables: &[usize]| -> usize {
            let max = tables
                .iter()
                .copied()
                .map(|table| if present(table) { counts[table] } else { 0 })
                .fold(0u32, u32::max);
            if max >= 65536 >> 2 {
                4
            } else {
                2
            }
        };
        let string_index = if heap_sizes & 1 != 0 { 4 } else { 2 };
        let guid_index = if heap_sizes & 2 != 0 { 4 } else { 2 };
        let blob_index = if heap_sizes & 4 != 0 { 4 } else { 2 };
        let type_def_or_ref = coded(&[0x01, 0x02, 0x1B]);
        let resolution_scope = coded(&[0x00, 0x1A, 0x23, 0x26, 0x27, 0x2B]);
        let has_custom = coded(&[
            0x06, 0x04, 0x01, 0x02, 0x08, 0x09, 0x0A, 0x0B, 0x0E, 0x17, 0x14, 0x1B, 0x20, 0x23,
            0x26, 0x27, 0x28, 0x2B, 0x32,
        ]);
        let member_parent = coded(&[0x02, 0x01, 0x1B, 0x06, 0x0A]);
        let has_constant = coded(&[0x04, 0x08, 0x17]);
        let has_decl_security = coded(&[0x02, 0x06, 0x20]);
        let has_field_marshal = coded(&[0x04, 0x08]);
        let has_semantics = coded(&[0x14, 0x17]);
        // ECMA-335 II.22 各表行大小；对 valid 中出现的每个表都要给出尺寸，
        // 缺一个就无法定位其后所有表的数据。
        let mut row_size: HashMap<usize, usize> = HashMap::new();
        let _ = (guid_index, has_custom, has_decl_security, has_field_marshal);
        let mut insert = |table: usize, size: usize| {
            row_size.insert(table, size);
        };
        insert(0x00, 2 + string_index + guid_index * 3); // Module
        insert(0x01, resolution_scope + string_index * 2); // TypeRef
        insert(
            0x02,
            4 + string_index * 2 + type_def_or_ref + simple(0x04) + simple(0x06),
        ); // TypeDef
        insert(0x03, simple(0x02)); // FieldPtr
        insert(0x04, 2 + string_index + blob_index); // Field
        insert(0x05, simple(0x06)); // MethodPtr
        insert(0x06, 4 + 2 + 2 + string_index + blob_index + simple(0x08)); // MethodDef
        insert(0x07, 2 + 2 + simple(0x02)); // ClassLayout
        insert(0x08, 2 + 2 + string_index); // Param
        insert(0x09, simple(0x02) + type_def_or_ref); // InterfaceImpl
        insert(0x0A, member_parent + string_index + blob_index); // MemberRef
        insert(0x0B, 2 + blob_index + has_constant); // Constant
        insert(0x0C, has_custom + coded(&[0x06, 0x0A]) + blob_index); // CustomAttribute
        insert(0x0D, has_field_marshal + blob_index); // FieldMarshal
        insert(0x0E, 2 + has_decl_security); // DeclSecurity
        insert(0x0F, 2 + 2 + simple(0x02)); // ClassLayout
        insert(0x10, 4 + simple(0x04)); // FieldLayout
        insert(0x11, blob_index); // StandAloneSig
        insert(0x12, simple(0x02)); // EventMap
        insert(0x13, simple(0x14)); // EventPtr
        insert(0x14, 2 + string_index + type_def_or_ref); // Event
        insert(0x15, simple(0x02)); // PropertyMap
        insert(0x16, simple(0x17)); // PropertyPtr
        insert(0x17, 2 + string_index + coded(&[0x04])); // Property
        insert(0x18, 2 + has_semantics + simple(0x06)); // MethodSemantics
        insert(0x19, simple(0x06) + type_def_or_ref); // MethodImpl
        insert(0x1A, 4 + string_index); // ModuleRef
        insert(0x1B, blob_index); // TypeSpec
        insert(0x1C, coded(&[0x04, 0x06]) + string_index + coded(&[0x1A])); // ImplMap
        insert(0x1D, 4 + simple(0x04)); // FieldRVA
        insert(0x1E, 8); // ENCLog
        insert(0x1F, 4); // ENCMap
        insert(0x20, 4 + 2 * 4 + 4 + blob_index + string_index * 2); // Assembly
        insert(0x21, 4 + 4); // AssemblyProcessor
        insert(0x22, 4 + 4 + 4); // AssemblyOS
        insert(0x23, 2 * 4 + 4 + blob_index + string_index * 2 + blob_index); // AssemblyRef
        insert(0x24, coded(&[0x23]) + 4 + 4 + 8); // AssemblyRefProcessor
        insert(0x25, coded(&[0x23]) + 4 + 4 + 4 + 8 + blob_index); // AssemblyRefOS
        insert(0x26, blob_index + 4 + string_index * 2); // File
        insert(0x27, 4 + 2 * 4 + string_index * 2 + type_def_or_ref); // ExportedType
        insert(0x28, 4 + 4 + string_index + coded(&[0x26])); // ManifestResource
        insert(0x29, simple(0x02) + simple(0x02)); // NestedClass
        insert(0x2A, 2 + 2 + string_index + coded(&[0x02, 0x06])); // GenericParam
        insert(0x2B, coded(&[0x2A, 0x06]) + blob_index); // MethodSpec
        insert(0x2C, coded(&[0x2A, 0x06]) + type_def_or_ref); // GenericParamConstraint
        for table in 0x30..=0x37 {
            insert(table, 0); // Portable PDB 表：正常对象 DLL 不出现，出现时按 0 行防御
        }
        let mut typedefs = Vec::new();
        let mut typerefs = Vec::new();
        let mut methods = Vec::new();
        let mut interface_impls = Vec::new();
        let strings = heap_slice(bytes, image.strings)?;
        let read_string = |offset: usize| -> String {
            let start = offset.min(strings.len());
            let stop = strings[start..]
                .iter()
                .position(|byte| *byte == 0)
                .map(|index| start + index)
                .unwrap_or(strings.len());
            String::from_utf8_lossy(&strings[start..stop]).into_owned()
        };
        let mut pos = rows_start;
        for (table, rows) in counts.iter().enumerate() {
            if !present(table) {
                continue;
            }
            let Some(size) = row_size.get(&table).copied() else {
                return Err(error(format!("存在未支持的表 {table:#x}")));
            };
            let count = *rows as usize;
            match table {
                TYPEREF => {
                    for _ in 0..count {
                        let row_end = pos
                            .checked_add(size)
                            .filter(|value| *value <= image.tables.1);
                        let Some(row_end) = row_end else {
                            return Err(error("TypeRef 行越界"));
                        };
                        let name_off = pos + resolution_scope;
                        let ns_off = name_off + string_index;
                        typerefs.push(TypeDef {
                            name: read_string(read_index(bytes, name_off, string_index)? as usize),
                            namespace: read_string(
                                read_index(bytes, ns_off, string_index)? as usize
                            ),
                            method_list: 0,
                        });
                        pos = row_end;
                    }
                }
                TYPEDEF => {
                    for _ in 0..count {
                        let row_end = pos
                            .checked_add(size)
                            .filter(|value| *value <= image.tables.1);
                        let Some(row_end) = row_end else {
                            return Err(error("TypeDef 行越界"));
                        };
                        let name_off = pos + 4;
                        let ns_off = name_off + string_index;
                        let method_off = ns_off + string_index + type_def_or_ref + simple(0x04);
                        let method_list = read_index(bytes, method_off, simple(0x06))?;
                        typedefs.push(TypeDef {
                            name: read_string(read_index(bytes, name_off, string_index)? as usize),
                            namespace: read_string(
                                read_index(bytes, ns_off, string_index)? as usize
                            ),
                            method_list,
                        });
                        pos = row_end;
                    }
                }
                METHODDEF => {
                    for _ in 0..count {
                        let row_end = pos
                            .checked_add(size)
                            .filter(|value| *value <= image.tables.1);
                        let Some(row_end) = row_end else {
                            return Err(error("MethodDef 行越界"));
                        };
                        let rva = u32::from_le_bytes(
                            bytes
                                .get(pos..pos + 4)
                                .ok_or_else(|| error("越界"))?
                                .try_into()
                                .unwrap(),
                        );
                        let name = read_string(read_index(bytes, pos + 8, string_index)? as usize);
                        methods.push(MethodDef { name, rva });
                        pos = row_end;
                    }
                }
                INTERFACEIMPL => {
                    for _ in 0..count {
                        let row_end = pos
                            .checked_add(size)
                            .filter(|value| *value <= image.tables.1);
                        let Some(row_end) = row_end else {
                            return Err(error("InterfaceImpl 行越界"));
                        };
                        let class = read_index(bytes, pos, simple(0x02))?;
                        let interface = read_index(bytes, pos + simple(0x02), type_def_or_ref)?;
                        interface_impls.push(InterfaceImpl { class, interface });
                        pos = row_end;
                    }
                }
                _ => pos += size * count,
            }
            if pos > image.tables.1 {
                return Err(error(format!("表 {table:#x} 数据越界")));
            }
        }
        Ok(Tables {
            typedefs,
            typerefs,
            methods,
            interface_impls,
        })
    }

    fn methods_for(&self, class_row: u32) -> Vec<&MethodDef> {
        let Some(index) = class_row
            .checked_sub(1)
            .map(|value| value as usize)
            .filter(|index| *index < self.typedefs.len())
        else {
            return Vec::new();
        };
        let start = self.typedefs[index].method_list as usize;
        let end = self
            .typedefs
            .get(index + 1)
            .map(|next| next.method_list as usize)
            .unwrap_or(self.methods.len() + 1);
        if start == 0 || end <= start {
            return Vec::new();
        }
        let first = (start - 1).min(self.methods.len());
        let last = (end - 1).min(self.methods.len());
        self.methods[first..last].iter().collect()
    }

    /// 判定接口是否为 ICities.IUserMod（C:S 模组入口接口，定义在主程序集
    /// ColossalAssembly）。模组 DLL 经 TypeRef（tag 1）引用；本程序集内定义
    /// 的 TypeDef（tag 0）同样接受。TypeSpec（tag 2）不参与判定。
    fn is_iuser_mod(&self, coded: u32) -> bool {
        let tag = coded & 3;
        if tag > 1 {
            return false;
        }
        let rows = if tag == 0 {
            &self.typedefs
        } else {
            &self.typerefs
        };
        let Some(type_row) = (coded >> 2)
            .checked_sub(1)
            .and_then(|row| rows.get(row as usize))
        else {
            return false;
        };
        type_row.namespace == "ICities" && type_row.name == "IUserMod"
    }
}

/// 提取方法体 IL 中的 `ldstr token; ret` 字符串；模式不符返回 None。
fn method_string(
    bytes: &[u8],
    image: &Image,
    user_heap: (usize, usize),
    method: &MethodDef,
) -> Option<String> {
    if method.rva == 0 {
        return None;
    }
    let start = image.rva(method.rva).ok()?;
    let header = *bytes.get(start)?;
    // FAT 方法体（bit0-1 == 0b11）：12 字节头 + Codesize。
    let (code_start, code_size) = if header & 0b11 == 0b11 {
        let flags_size = u16::from_le_bytes(bytes.get(start..start + 2)?.try_into().unwrap());
        let header_size = ((flags_size >> 12) as usize) * 4;
        let size =
            u32::from_le_bytes(bytes.get(start + 4..start + 8)?.try_into().unwrap()) as usize;
        (start + header_size.max(12), size)
    } else {
        // TINY 方法体：高 6 位 = Codesize。
        ((start + 1), (header >> 2) as usize)
    };
    let code = bytes.get(code_start..code_start + code_size)?;
    // 模式：ldstr(0x72) + token(4B) + ret(0x2A)。JIT 前的 C:S 模组就是这形态；
    // 其余形态（多语句、控制流）按 None 处理，调用方降级。
    if code.len() == 6 && code[0] == 0x72 && code[5] == 0x2A {
        let token = u32::from_le_bytes(code[1..5].try_into().unwrap());
        return user_string(bytes, user_heap, token);
    }
    None
}

/// #US 堆取字符串：token 高字节必须 0x70，堆内偏移从堆首 +1 起，
/// Blob 长度后为 UTF-16LE + 1 字节标志位（剔除）。
fn user_string(bytes: &[u8], heap: (usize, usize), token: u32) -> Option<String> {
    if token >> 24 != 0x70 {
        return None;
    }
    let data = heap_slice(bytes, heap).ok()?;
    let offset = (token & 0x00FF_FFFF) as usize;
    if offset == 0 || offset >= data.len() {
        return None;
    }
    let mut cursor = Reader {
        bytes: data,
        pos: offset,
    };
    let length = cursor.compressed_u32().ok()? as usize;
    let body_start = cursor.pos;
    if length == 0 || body_start + length > data.len() {
        return None;
    }
    let blob = &data[body_start..body_start + length];
    let body = blob.get(..length - 1)?;
    let units: Vec<u16> = body
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| u16::from_le_bytes(*pair))
        .collect();
    Some(String::from_utf16_lossy(&units))
}

struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn u8(&mut self) -> Result<u8, String> {
        let byte = *self.bytes.get(self.pos).ok_or_else(|| error("越界"))?;
        self.pos += 1;
        Ok(byte)
    }
    fn u32(&mut self) -> Result<u32, String> {
        let bytes = self
            .bytes
            .get(self.pos..self.pos + 4)
            .ok_or_else(|| error("越界"))?;
        self.pos += 4;
        Ok(u32::from_le_bytes(bytes.try_into().unwrap()))
    }
    fn u64(&mut self) -> Result<u64, String> {
        let bytes = self
            .bytes
            .get(self.pos..self.pos + 8)
            .ok_or_else(|| error("越界"))?;
        self.pos += 8;
        Ok(u64::from_le_bytes(bytes.try_into().unwrap()))
    }
    fn skip(&mut self, count: usize) -> Result<(), String> {
        self.pos = self
            .pos
            .checked_add(count)
            .filter(|end| *end <= self.bytes.len())
            .ok_or_else(|| error("越界"))?;
        Ok(())
    }
    /// ECMA-335 压缩无符号整数（#US/#Blob 长度前缀）。
    fn compressed_u32(&mut self) -> Result<u32, String> {
        let first = self.u8()?;
        if first & 0x80 == 0 {
            return Ok(first as u32);
        }
        if first & 0x40 == 0 {
            return Ok((((first & 0x3F) as u32) << 8) | self.u8()? as u32);
        }
        let bytes = self
            .bytes
            .get(self.pos..self.pos + 2)
            .ok_or_else(|| error("越界"))?;
        self.pos += 2;
        Ok((((first & 0x1F) as u32) << 24)
            | (bytes[0] as u32) << 16
            | (bytes[1] as u32) << 8
            | self.u8()? as u32)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_non_pe() {
        assert!(extract(b"not a dll").is_err());
        assert!(extract(b"MZ").is_err());
    }

    #[test]
    fn empty_input_errors_without_panic() {
        assert!(extract(&[]).is_err());
    }
}
