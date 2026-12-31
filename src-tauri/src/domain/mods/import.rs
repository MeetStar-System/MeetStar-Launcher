//! Paradox 模组导入。先在目标卷的隔离临时目录复制或解压，验证后注册描述文件。

use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use super::{descriptor, manifest};

const MAX_BYTES: u64 = 4 * 1024 * 1024 * 1024;
const MAX_ENTRIES: usize = 100_000;

pub(super) fn portable_component(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    !name.is_empty()
        && name != "."
        && name != ".."
        && name.len() <= 255
        && !name.ends_with(['.', ' '])
        && !name
            .chars()
            .any(|ch| ch.is_control() || "<>:\"/\\|?*".contains(ch))
        && !matches!(
            stem.as_str(),
            "CON"
                | "PRN"
                | "AUX"
                | "NUL"
                | "COM1"
                | "COM2"
                | "COM3"
                | "COM4"
                | "COM5"
                | "COM6"
                | "COM7"
                | "COM8"
                | "COM9"
                | "LPT1"
                | "LPT2"
                | "LPT3"
                | "LPT4"
                | "LPT5"
                | "LPT6"
                | "LPT7"
                | "LPT8"
                | "LPT9"
        )
}

fn invalid(message: &str) -> String {
    format!("MOD_INVALID: {message}")
}
fn io_error(error: impl std::fmt::Display) -> String {
    format!("MOD_IO: {error}")
}

pub(super) fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    metadata.file_type().is_symlink()
}

#[derive(Default)]
struct Budget {
    entries: usize,
    bytes: u64,
}
impl Budget {
    fn entry(&mut self, depth: usize) -> Result<(), String> {
        self.entries += 1;
        if self.entries > MAX_ENTRIES || depth > 64 {
            return Err(invalid("模组目录层级或条目数量超限"));
        }
        Ok(())
    }
    fn copy(&mut self, reader: impl Read, target: &Path) -> Result<(), String> {
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(target)
            .map_err(io_error)?;
        let bytes = io::copy(&mut reader.take(MAX_BYTES - self.bytes + 1), &mut output)
            .map_err(io_error)?;
        if bytes > MAX_BYTES - self.bytes {
            return Err(invalid("模组内容超过 4 GiB"));
        }
        self.bytes += bytes;
        Ok(())
    }
}

fn copy_folder(
    source: &Path,
    target: &Path,
    budget: &mut Budget,
    depth: usize,
) -> Result<(), String> {
    for entry in fs::read_dir(source).map_err(io_error)? {
        let entry = entry.map_err(io_error)?;
        budget.entry(depth)?;
        let name = entry.file_name();
        if !name.to_str().is_some_and(portable_component) {
            return Err(invalid("模组文件名无效"));
        }
        let metadata = fs::symlink_metadata(entry.path()).map_err(io_error)?;
        if is_link(&metadata) {
            return Err(invalid("模组包含符号链接或重解析点"));
        }
        let target_path = target.join(name);
        if metadata.is_dir() {
            fs::create_dir(&target_path).map_err(io_error)?;
            copy_folder(&entry.path(), &target_path, budget, depth + 1)?;
        } else if metadata.is_file() {
            budget.copy(
                fs::File::open(entry.path()).map_err(io_error)?,
                &target_path,
            )?;
        } else {
            return Err(invalid("模组包含特殊文件"));
        }
    }
    Ok(())
}

fn extract(source: &Path, target: &Path) -> Result<(), String> {
    let mut archive =
        zip::ZipArchive::new(fs::File::open(source).map_err(io_error)?).map_err(invalid_zip)?;
    if archive.len() > MAX_ENTRIES {
        return Err(invalid("ZIP 条目数量超限"));
    }
    let mut budget = Budget::default();
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(invalid_zip)?;
        let name = entry.name().map_err(invalid_zip)?;
        let name = name.trim_end_matches('/');
        let components: Vec<_> = name.split('/').collect();
        budget.entry(components.len())?;
        if !components.iter().all(|name| portable_component(name))
            || entry.enclosed_name().is_none()
            || entry
                .unix_mode()
                .is_some_and(|mode| !matches!(mode & 0o170000, 0 | 0o100000 | 0o040000))
        {
            return Err(invalid("ZIP 含有非法路径或特殊文件"));
        }
        let path: PathBuf = components
            .iter()
            .fold(target.to_path_buf(), |path, part| path.join(part));
        if entry.is_dir() {
            fs::create_dir_all(&path).map_err(io_error)?;
        } else {
            if entry.size() > MAX_BYTES - budget.bytes {
                return Err(invalid("ZIP 解压内容超过 4 GiB"));
            }
            fs::create_dir_all(path.parent().unwrap()).map_err(io_error)?;
            budget.copy(&mut entry, &path)?;
        }
    }
    Ok(())
}

fn invalid_zip(error: zip::result::ZipError) -> String {
    invalid(&error.to_string())
}

/// 只从宿主定位的工坊目录复制，保留原始内容，在同一卷准备完成后才注册。
pub(super) fn copy_workshop(
    game_dir: &Path,
    source: &Path,
    id: &str,
    cities: bool,
) -> Result<String, String> {
    if !manifest::numeric_id(id)
        || !source.is_absolute()
        || source.file_name().and_then(|v| v.to_str()) != Some(id)
        || !source.is_dir()
        || is_link(&fs::symlink_metadata(source).map_err(io_error)?)
    {
        return Err(invalid("工坊目录无效"));
    }
    let root = if cities {
        game_dir.join("Addons/Mods")
    } else {
        game_dir.join("mod")
    };
    fs::create_dir_all(&root).map_err(io_error)?;
    if is_link(&fs::symlink_metadata(&root).map_err(io_error)?)
        || root
            .canonicalize()
            .map_err(io_error)?
            .starts_with(source.canonicalize().map_err(io_error)?)
    {
        return Err(invalid("本地插件目录无效"));
    }
    let install_dir = if cities {
        root.clone()
    } else {
        super::paths::install_dir(game_dir)?
    };
    let stem = format!("msl_local_steam_{id}");
    let mut name = stem.clone();
    for n in 1..=2000 {
        if !install_dir.join(&name).exists() && !root.join(format!("{name}.mod")).exists() {
            break;
        }
        name = format!("{stem}_{n}");
    }
    let target = install_dir.join(&name);
    let staging = tempfile::Builder::new()
        .prefix("_msl_copy_")
        .tempdir_in(&install_dir)
        .map_err(io_error)?;
    let payload = staging.path().join("payload");
    fs::create_dir(&payload).map_err(io_error)?;
    super::content::copy_installed(source, &payload)?;
    let mut registration = None;
    if cities {
        super::cs::validate_plugin(&payload)?;
    } else {
        let descriptor_path = payload.join("descriptor.mod");
        let (_, details) = descriptor::read_details(&descriptor_path).map_err(|e| invalid(&e))?;
        if !details
            .fields
            .get("name")
            .is_some_and(|s| !s.trim().is_empty())
        {
            return Err(invalid("缺少模组名称"));
        }
        fs::write(&descriptor_path, &details.portable_text).map_err(io_error)?;
        let mut file = tempfile::NamedTempFile::new_in(&root).map_err(io_error)?;
        use std::io::Write;
        write!(
            file,
            "{}\npath=\"{}\"\n",
            details.portable_text,
            super::paths::reference(game_dir, &target)?
        )
        .map_err(io_error)?;
        file.as_file().sync_all().map_err(io_error)?;
        registration = Some(file);
    }
    if target.exists() {
        return Err(invalid("本地模组已存在"));
    }
    fs::rename(&payload, &target).map_err(io_error)?;
    if let Some(file) = registration {
        if let Err(error) = file.persist_noclobber(root.join(format!("{name}.mod"))) {
            fs::rename(&target, &payload).map_err(io_error)?;
            return Err(io_error(error.error));
        }
        Ok(format!("local:{name}.mod"))
    } else {
        Ok(format!("local:{name}"))
    }
}

/// 安装目录或 ZIP 载荷到任意模组根下的新目录。C:S 无描述文件注册环节，
/// 复用来源校验、预算复制与防覆盖守卫，返回实际落盘目录名。
pub(super) fn install_into(
    target_root: &Path,
    source: &Path,
    dir_name: &str,
) -> Result<String, String> {
    if !portable_component(dir_name) || dir_name.len() > 100 {
        return Err(invalid("模组名称无效"));
    }
    if !source.is_absolute() {
        return Err(invalid("模组来源需要绝对路径"));
    }
    let metadata = fs::symlink_metadata(source).map_err(io_error)?;
    if is_link(&metadata) {
        return Err(invalid("模组来源为符号链接"));
    }
    let is_zip = metadata.is_file()
        && source
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"));
    if !metadata.is_dir() && !is_zip {
        return Err(invalid("请选择模组目录或 ZIP 文件"));
    }
    fs::create_dir_all(target_root).map_err(io_error)?;
    if is_link(&fs::symlink_metadata(target_root).map_err(io_error)?) {
        return Err(invalid("模组目录为符号链接"));
    }
    if metadata.is_dir()
        && fs::canonicalize(target_root)
            .map_err(io_error)?
            .starts_with(fs::canonicalize(source).map_err(io_error)?)
    {
        return Err(invalid("来源目录包含目标模组目录"));
    }
    let target = target_root.join(dir_name);
    match fs::symlink_metadata(&target) {
        Ok(_) => return Err(invalid("同名模组已存在")),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(io_error(e)),
    }
    let staging = tempfile::tempdir_in(target_root).map_err(io_error)?;
    let payload = staging.path().join("payload");
    fs::create_dir(&payload).map_err(io_error)?;
    if is_zip {
        extract(source, &payload)?;
    } else {
        copy_folder(source, &payload, &mut Budget::default(), 1)?;
    }
    let mut root = payload;
    if !root.join("descriptor.mod").is_file() && is_zip {
        let children = fs::read_dir(&root)
            .map_err(io_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(io_error)?;
        if children.len() == 1 && children[0].path().is_dir() {
            root = children[0].path();
        }
    }
    if target.exists() {
        return Err(invalid("同名模组已存在"));
    }
    super::cs::validate_plugin(&root)?;
    fs::rename(&root, &target).map_err(io_error)?;
    Ok(dir_name.to_string())
}

pub(super) fn install(
    game_dir: &Path,
    source: &Path,
    local_name: Option<&str>,
    paradox_id: Option<&str>,
) -> Result<String, String> {
    if !source.is_absolute() {
        return Err(invalid("模组来源需要绝对路径"));
    }
    let metadata = fs::symlink_metadata(source).map_err(io_error)?;
    if is_link(&metadata) {
        return Err(invalid("模组来源为符号链接"));
    }
    let is_zip = metadata.is_file()
        && source
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"));
    if !metadata.is_dir() && !is_zip {
        return Err(invalid("请选择模组目录或 ZIP 文件"));
    }
    let mod_name = if let Some(id) = paradox_id {
        if !manifest::numeric_id(id) {
            return Err(invalid("Paradox Mods ID 无效"));
        }
        format!("msl_paradox_{id}")
    } else {
        let name = local_name
            .filter(|name| !name.is_empty())
            .or_else(|| {
                if is_zip {
                    source.file_stem()
                } else {
                    source.file_name()
                }
                .and_then(|name| name.to_str())
            })
            .ok_or_else(|| invalid("模组名称无效"))?;
        if !portable_component(name) || name.len() > 100 {
            return Err(invalid("模组名称无效"));
        }
        format!("msl_local_{name}")
    };
    let mod_dir = game_dir.join("mod");
    fs::create_dir_all(&mod_dir).map_err(io_error)?;
    if is_link(&fs::symlink_metadata(&mod_dir).map_err(io_error)?) {
        return Err(invalid("游戏模组目录为符号链接"));
    }
    if metadata.is_dir()
        && fs::canonicalize(&mod_dir)
            .map_err(io_error)?
            .starts_with(fs::canonicalize(source).map_err(io_error)?)
    {
        return Err(invalid("来源目录包含目标模组目录"));
    }
    let install_dir = super::paths::install_dir(game_dir)?;
    if metadata.is_dir()
        && install_dir
            .canonicalize()
            .map_err(io_error)?
            .starts_with(source.canonicalize().map_err(io_error)?)
    {
        return Err(invalid("来源目录包含安装目录"));
    }
    let target = install_dir.join(&mod_name);
    let descriptor_path = mod_dir.join(format!("{mod_name}.mod"));
    for path in [&target, &descriptor_path] {
        match fs::symlink_metadata(path) {
            Ok(_) => return Err(invalid("同名模组已存在")),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(io_error(e)),
        }
    }
    let staging = tempfile::tempdir_in(&install_dir).map_err(io_error)?;
    let payload = staging.path().join("payload");
    fs::create_dir(&payload).map_err(io_error)?;
    if is_zip {
        extract(source, &payload)?;
    } else {
        copy_folder(source, &payload, &mut Budget::default(), 1)?;
    }
    let mut root = payload;
    if !root.join("descriptor.mod").is_file() && is_zip {
        let children = fs::read_dir(&root)
            .map_err(io_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(io_error)?;
        if children.len() == 1 && children[0].path().is_dir() {
            root = children[0].path();
        }
    }
    let (_, details) =
        descriptor::read_details(&root.join("descriptor.mod")).map_err(|e| invalid(&e))?;
    if !details
        .fields
        .get("name")
        .is_some_and(|name| !name.trim().is_empty())
    {
        return Err(invalid("descriptor.mod 缺少名称"));
    }
    let location = super::paths::reference(game_dir, &target)?;
    let registered = format!("{}\npath=\"{location}\"\n", details.portable_text);
    let mut descriptor_file = tempfile::NamedTempFile::new_in(&mod_dir).map_err(io_error)?;
    use std::io::Write;
    descriptor_file
        .write_all(registered.as_bytes())
        .map_err(io_error)?;
    descriptor_file.as_file().sync_all().map_err(io_error)?;
    if target.exists() || descriptor_path.exists() {
        return Err(invalid("同名模组已存在"));
    }
    fs::rename(&root, &target).map_err(io_error)?;
    if let Err(error) = descriptor_file.persist_noclobber(&descriptor_path) {
        fs::rename(&target, &root).map_err(io_error)?;
        return Err(io_error(error.error));
    }
    Ok(if let Some(id) = paradox_id {
        format!("paradox:{id}")
    } else {
        format!("local:{mod_name}.mod")
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn installs_folder_without_overwriting() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source");
        fs::create_dir(&source).unwrap();
        fs::write(source.join("descriptor.mod"),r#"name="Sample" path="E:/author" unknown={nested=yes} archive="old.zip" dependencies={"Base"}"#).unwrap();
        fs::write(source.join("sample.txt"), "test").unwrap();
        let game = dir.path().join("game");
        assert_eq!(
            install(&game, &source, Some("example"), None).unwrap(),
            "local:msl_local_example.mod"
        );
        assert!(game.join("mod/msl_local_example/sample.txt").is_file());
        let (text, details) =
            descriptor::read_details(&game.join("mod/msl_local_example.mod")).unwrap();
        assert!(!text.contains("E:/author") && !text.contains("old.zip"));
        assert_eq!(details.fields["path"], "mod/msl_local_example");
        assert_eq!(details.dependencies.unwrap(), ["Base"]);
        assert!(install(&game, &source, Some("example"), None).is_err());
        assert_eq!(
            install(&game, &source, None, Some("123")).unwrap(),
            "paradox:123"
        );
    }
    #[test]
    fn rejects_traversal_zip() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("bad.zip");
        let mut zip = zip::ZipWriter::new(fs::File::create(&source).unwrap());
        zip.start_file("../escaped.mod", zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.finish().unwrap();
        assert!(install(&dir.path().join("game"), &source, None, None).is_err());
        assert!(!dir.path().join("escaped.mod").exists());
    }

    #[test]
    fn installs_wrapped_zip_and_scans_paradox_reference() {
        use std::io::Write;
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("example.zip");
        let mut zip = zip::ZipWriter::new(fs::File::create(&source).unwrap());
        zip.start_file(
            "wrapper/descriptor.mod",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
        zip.write_all(b"name=\"Sample\"\nremote_file_id=456")
            .unwrap();
        zip.start_file(
            "wrapper/common/example.txt",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
        zip.write_all(b"test").unwrap();
        zip.finish().unwrap();
        let game = dir.path().join("game");
        assert_eq!(
            install(&game, &source, None, Some("123")).unwrap(),
            "paradox:123"
        );
        assert!(game
            .join("mod/msl_paradox_123/common/example.txt")
            .is_file());
        let (entries, _) =
            super::super::paradox::scan(super::super::adapters::HOI4, &game).unwrap();
        assert!(entries
            .iter()
            .any(|entry| entry.info.id == "paradox:123" && entry.info.is_available));
    }
}
