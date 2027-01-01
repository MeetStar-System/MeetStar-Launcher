//! 按游戏定位本地存档和备份。所有复制均先写临时文件，再以新名称发布。

use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{self, Read, Seek};
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use super::{config, mods};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SaveLibrary {
    directory: PathBuf,
    is_custom: bool,
    files: Vec<SaveFile>,
    backups: Vec<SaveFile>,
    cloud: Vec<SaveFile>,
    cloud_status: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SaveFile {
    save_type: &'static str,
    name: String,
    revision: String,
    modified_at: u64,
    bytes: u64,
    date: Option<String>,
    country: Option<String>,
    version: Option<String>,
}

#[derive(Deserialize, Serialize, Default)]
struct Settings {
    directory: Option<PathBuf>,
}

#[derive(Clone)]
pub(crate) struct SaveFolders {
    settings_path: PathBuf,
    pub(crate) directory: PathBuf,
    backups_dir: PathBuf,
    default_dir: PathBuf,
    extension: &'static str,
}

pub(crate) fn save_io(error: impl std::fmt::Display) -> String {
    format!("SAVE_IO: {error}")
}

const EXISTS: &str = "SAVE_EXISTS: 同名存档已存在";
const CHANGED: &str = "SAVE_CHANGED: 存档已修改或移走，请刷新后重试";

impl SaveFolders {
    pub(crate) fn for_app(
        executable_path: &str,
        documents_dir: &Path,
    ) -> Result<Option<Self>, String> {
        let Some(kind) = mods::game_kind(executable_path) else {
            return Ok(None);
        };
        let game = kind.storage_id();
        let extension = match game {
            "hoi4" => "hoi4",
            "eu4" => "eu4",
            "stellaris" => "sav",
            "cities_skylines" => "crp",
            _ => return Ok(None),
        };
        let default_dir = match kind {
            mods::Kind::Cities => mods::cities_data_dir().join("Saves"),
            mods::Kind::Paradox(profile) => GameInstallation::read(executable_path)
                .filter(|install| install.game_id == game)
                .and_then(|install| install.user_directory(documents_dir))
                .unwrap_or_else(|| profile.data_dir(documents_dir))
                .join("save games"),
        };
        if matches!(kind, mods::Kind::Cities) && !default_dir.is_absolute() {
            return Err(save_io("无法定位游戏存档目录"));
        }
        let root_dir = config::default_directory().join("saves").join(game);
        let settings_path = root_dir.join("library.json");
        let settings: Settings = match fs::read(&settings_path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(save_io)?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => Settings::default(),
            Err(error) => return Err(save_io(error)),
        };
        Ok(Some(Self {
            directory: settings.directory.unwrap_or_else(|| default_dir.clone()),
            default_dir,
            backups_dir: root_dir.join("backups"),
            settings_path,
            extension,
        }))
    }

    pub(crate) fn extension(&self) -> &'static str {
        self.extension
    }

    pub(crate) fn set_directory(&mut self, directory: Option<PathBuf>) -> Result<(), String> {
        let directory = directory
            .map(|path| {
                if !path.is_absolute() || !path.is_dir() {
                    return Err(save_io("请选择已存在的绝对目录"));
                }
                let path = path.canonicalize().map_err(save_io)?;
                let settings_dir = self.settings_path.parent().unwrap();
                fs::create_dir_all(settings_dir).map_err(save_io)?;
                if path.starts_with(settings_dir.canonicalize().map_err(save_io)?) {
                    return Err(save_io("请选择备份目录以外的位置"));
                }
                Ok(path)
            })
            .transpose()?;
        let settings = Settings { directory };
        let parent = self.settings_path.parent().unwrap();
        fs::create_dir_all(parent).map_err(save_io)?;
        let mut staged = tempfile::NamedTempFile::new_in(parent).map_err(save_io)?;
        serde_json::to_writer(staged.as_file_mut(), &settings).map_err(save_io)?;
        staged.persist(&self.settings_path).map_err(save_io)?;
        self.directory = settings
            .directory
            .unwrap_or_else(|| self.default_dir.clone());
        Ok(())
    }

    fn cloud_folders(&self) -> Result<Option<Self>, String> {
        let Some(user_dir) = mods::online::active_user_dir().map_err(save_io)? else {
            return Ok(None);
        };
        self.cloud_folders_in(&user_dir)
    }

    fn cloud_folders_in(&self, user_dir: &Path) -> Result<Option<Self>, String> {
        let relative_dir = match self.extension {
            "hoi4" => "394360/remote/save games",
            "eu4" => "236850/remote/save games",
            "sav" => "281990/remote/save games",
            "crp" => "255710/remote",
            _ => return Ok(None),
        };
        let directory = user_dir.join(relative_dir);
        if directory.try_exists().map_err(save_io)?
            && !directory
                .canonicalize()
                .map_err(save_io)?
                .starts_with(user_dir.canonicalize().map_err(save_io)?)
        {
            return Err(save_io("云缓存目录越界"));
        }
        Ok(Some(Self {
            directory,
            ..self.clone()
        }))
    }

    pub(crate) fn cloud_source(&self, file: &str, expected: &str) -> Result<PathBuf, String> {
        self.cloud_folders()?
            .ok_or(CHANGED)?
            .checked(false, file, expected)
    }

    pub(crate) fn edit_local(
        &self,
        file: &str,
        expected: &str,
        stem: &str,
        rename: bool,
    ) -> Result<(), String> {
        let source = self.checked(false, file, expected)?;
        if stem.trim().is_empty()
            || stem.ends_with([' ', '.'])
            || stem
                .chars()
                .any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c))
        {
            return Err(save_io("文件名无效"));
        }
        let parent = source.parent().ok_or(CHANGED)?;
        let target = self
            .child(parent, &format!("{stem}.{}", self.extension))
            .ok_or(CHANGED)?;
        if target.try_exists().map_err(save_io)? {
            return Err(EXISTS.into());
        }
        if !rename {
            return self.copy(&source, Destination::Export(&target));
        }
        rename_new(&source, &target).map_err(|e| {
            if e.kind() == io::ErrorKind::AlreadyExists {
                EXISTS.to_owned()
            } else {
                save_io(e)
            }
        })
    }

    /// 仅回收指定修订的备份。系统拒绝时报告错误，保留原文件。
    pub(crate) fn recycle_backup(&self, file: &str, expected: &str) -> Result<(), String> {
        let path = self.checked(true, file, expected)?;
        trash::delete(path).map_err(save_io)
    }

    pub(crate) fn copy_cloud(&self, file: &str, expected: &str) -> Result<(), String> {
        let cloud = self.cloud_folders()?.ok_or(CHANGED)?;
        let path = cloud.checked(false, file, expected)?;
        self.copy(&path, Destination::Cloud(&cloud.directory))
    }

    pub(crate) fn delete_local(&self, file: &str, expected: &str) -> Result<(), String> {
        let source = self.checked(false, file, expected)?;
        self.copy(&source, Destination::Backup)?;
        fs::remove_file(self.checked(false, file, expected)?).map_err(save_io)
    }

    pub(crate) fn list(&self, include_metadata: bool) -> Result<SaveLibrary, String> {
        let (cloud, cloud_status) = match self.cloud_folders().and_then(|folders| {
            folders
                .map(|f| f.scan(&f.directory, include_metadata))
                .transpose()
        }) {
            Ok(Some(files)) => (files, "ready"),
            Ok(None) => (Vec::new(), "unknown"),
            Err(_) => (Vec::new(), "error"),
        };
        Ok(SaveLibrary {
            cloud,
            cloud_status,
            is_custom: self.directory != self.default_dir,
            directory: self.directory.clone(),
            files: self.scan(&self.directory, include_metadata)?,
            backups: self.scan(&self.backups_dir, false)?,
        })
    }

    fn scan(&self, dir: &Path, include_metadata: bool) -> Result<Vec<SaveFile>, String> {
        let mut files = Vec::new();
        self.scan_dir(dir, None, &mut files)?;
        files.sort_unstable_by(|a, b| b.modified_at.cmp(&a.modified_at).then(a.name.cmp(&b.name)));
        if include_metadata && self.extension != "crp" {
            for file in &mut files {
                if let Ok(path) = self.checked(false, &file.name, &file.revision) {
                    read_header(&path, self.extension, file);
                }
            }
        }
        Ok(files)
    }

    fn scan_dir(
        &self,
        dir: &Path,
        campaign: Option<&str>,
        files: &mut Vec<SaveFile>,
    ) -> Result<(), String> {
        let children = match fs::read_dir(dir) {
            Ok(children) => children,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(save_io(error)),
        };
        for entry in children {
            let entry = entry.map_err(save_io)?;
            let Some(name) = entry.file_name().into_string().ok() else {
                continue;
            };
            if self.extension == "sav"
                && campaign.is_none()
                && entry.file_type().map_err(save_io)?.is_dir()
            {
                if let Some(folder) = campaign_dir(dir, &name, false) {
                    self.scan_dir(&folder, Some(&name), files)?;
                }
                continue;
            }
            let Some(path) = self.child(dir, &name) else {
                continue;
            };
            let info = match fs::symlink_metadata(&path) {
                Ok(info) if info.is_file() => info,
                Ok(_) => continue,
                Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                Err(error) => return Err(save_io(error)),
            };
            if self.extension == "crp" {
                match File::open(&path).and_then(|file| is_cities_save(file, info.len())) {
                    Ok(true) => {}
                    Ok(false) => continue,
                    Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                    Err(error) => return Err(save_io(error)),
                }
            }
            let modified = modified(&info);
            files.push(SaveFile {
                save_type: save_type(&name),
                name: campaign.map_or_else(|| name.clone(), |parent| format!("{parent}/{name}")),
                revision: file_revision(&path, &info),
                modified_at: modified.as_millis() as u64,
                bytes: info.len(),
                date: None,
                country: None,
                version: None,
            });
        }
        Ok(())
    }

    fn child(&self, dir: &Path, name: &str) -> Option<PathBuf> {
        let path = Path::new(name);
        if !matches!(path.components().next(), Some(Component::Normal(part)) if part == name)
            || name.contains(['/', char::from(92), ':'])
            || !path.extension()?.eq_ignore_ascii_case(self.extension)
        {
            return None;
        }
        Some(dir.join(path))
    }

    pub(crate) fn checked(
        &self,
        backup: bool,
        name: &str,
        expected: &str,
    ) -> Result<PathBuf, String> {
        let dir = if backup {
            &self.backups_dir
        } else {
            &self.directory
        };
        let path = if let Some((campaign, file)) =
            name.split_once('/').filter(|_| self.extension == "sav")
        {
            let folder = campaign_dir(dir, campaign, false).ok_or(CHANGED)?;
            self.child(&folder, file)
        } else {
            self.child(dir, name)
        }
        .ok_or(CHANGED)?;
        let info = fs::symlink_metadata(&path).map_err(|_| CHANGED)?;
        if !info.is_file() || file_revision(&path, &info) != expected {
            return Err(CHANGED.into());
        }
        if self.extension == "crp"
            && !is_cities_save(File::open(&path).map_err(save_io)?, info.len()).map_err(save_io)?
        {
            return Err(CHANGED.into());
        }
        Ok(path)
    }

    pub(crate) fn copy(
        &self,
        source_path: &Path,
        destination: Destination<'_>,
    ) -> Result<(), String> {
        if !source_path.is_absolute() {
            return Err(save_io("存档路径无效"));
        }
        let name = source_path
            .file_name()
            .and_then(|part| part.to_str())
            .ok_or_else(|| save_io("存档文件名无效"))?;
        let (dir, name, allow_suffix) = match destination {
            Destination::Library | Destination::Cloud(_) => (&self.directory as &Path, name, true),
            Destination::Backup => (&self.backups_dir as &Path, name, true),
            Destination::ExportDirectory(dir) if dir.is_absolute() && dir.is_dir() => {
                (dir, name, true)
            }
            Destination::Export(path) if path.is_absolute() => (
                path.parent().ok_or_else(|| save_io("导出目录无效"))?,
                path.file_name()
                    .and_then(|part| part.to_str())
                    .ok_or_else(|| save_io("导出文件名无效"))?,
                false,
            ),
            Destination::Export(_) | Destination::ExportDirectory(_) => {
                return Err(save_io("导出目录无效"))
            }
        };
        // 群星不同战役常有同名自动存档。仅由已校验的库内来源继承战役目录。
        let campaign = if self.extension == "sav"
            && allow_suffix
            && !matches!(destination, Destination::ExportDirectory(_))
        {
            let from = if let Destination::Cloud(root) = destination {
                root
            } else if dir == self.backups_dir {
                &self.directory
            } else {
                &self.backups_dir
            };
            source_path
                .parent()
                .filter(|parent| parent.parent() == Some(from))
                .and_then(|p| p.file_name()?.to_str())
        } else {
            None
        };
        let target_dir = if let Some(folder) = campaign {
            fs::create_dir_all(dir).map_err(save_io)?;
            campaign_dir(dir, folder, true).ok_or(CHANGED)?
        } else {
            dir.to_path_buf()
        };
        let dir = &target_dir;
        let target_path = self
            .child(dir, name)
            .ok_or_else(|| save_io("存档扩展名不匹配"))?;
        let before = fs::symlink_metadata(source_path).map_err(save_io)?;
        if !before.is_file() {
            return Err(save_io("来源必须是独立的存档文件"));
        }
        let mut source = File::open(source_path).map_err(save_io)?;
        let opened = source.metadata().map_err(save_io)?;
        if !opened.is_file() || revision(&before) != revision(&opened) {
            return Err(CHANGED.into());
        }
        if allow_suffix {
            fs::create_dir_all(dir).map_err(save_io)?;
        }
        let mut staged = tempfile::NamedTempFile::new_in(dir).map_err(save_io)?;
        let bytes = io::copy(&mut source, staged.as_file_mut()).map_err(save_io)?;
        let after = fs::symlink_metadata(source_path).map_err(save_io)?;
        if !after.is_file() || revision(&after) != revision(&before) || bytes != before.len() {
            return Err(CHANGED.into());
        }
        if self.extension == "crp" {
            let file = staged.as_file_mut();
            file.rewind().map_err(save_io)?;
            if !is_cities_save(file, bytes).map_err(save_io)? {
                return Err(save_io("文件不含都市天际线存档条目"));
            }
        }
        staged.as_file().sync_all().map_err(save_io)?;
        let stem = target_path
            .file_stem()
            .and_then(|part| part.to_str())
            .ok_or_else(|| save_io("文件名无效"))?;
        for index in 0..1000 {
            let path = if index == 0 {
                target_path.clone()
            } else {
                dir.join(format!("{stem} ({index}).{}", self.extension))
            };
            match staged.persist_noclobber(path) {
                Ok(_) => return Ok(()),
                Err(error)
                    if allow_suffix && error.error.kind() == io::ErrorKind::AlreadyExists =>
                {
                    staged = error.file
                }
                Err(error) => return Err(save_io(error.error)),
            }
        }
        Err(save_io("同名副本过多"))
    }
}

pub(crate) enum Destination<'a> {
    Library,
    Cloud(&'a Path),
    Backup,
    Export(&'a Path),
    ExportDirectory(&'a Path),
}

fn modified(info: &fs::Metadata) -> std::time::Duration {
    info.modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .unwrap_or_default()
}

// 同目录改名必须由系统在一次操作中拒绝覆盖，避免检查后目标文件被占用。
#[cfg(windows)]
fn rename_new(source: &Path, target: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    let wide = |p: &Path| p.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
    let source = wide(source);
    let target = wide(target);
    // 两个缓冲区均以 NUL 终止，调用期间保持有效。
    if unsafe {
        windows_sys::Win32::Storage::FileSystem::MoveFileW(source.as_ptr(), target.as_ptr())
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn rename_new(source: &Path, target: &Path) -> io::Result<()> {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let source = CString::new(source.as_os_str().as_bytes())?;
    let target = CString::new(target.as_os_str().as_bytes())?;
    // CString 在系统调用返回前持有两个路径。
    if unsafe { libc::renamex_np(source.as_ptr(), target.as_ptr(), libc::RENAME_EXCL) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(not(any(windows, target_os = "macos")))]
fn rename_new(source: &Path, target: &Path) -> io::Result<()> {
    fs::hard_link(source, target)?;
    fs::remove_file(source)
}

fn file_revision(path: &Path, info: &fs::Metadata) -> String {
    use sha2::{Digest, Sha256};
    format!(
        "{:x}:{}",
        Sha256::digest(path.as_os_str().as_encoded_bytes()),
        revision(info)
    )
}

fn save_type(name: &str) -> &'static str {
    let Some(stem) = Path::new(name).file_stem().and_then(|s| s.to_str()) else {
        return "unknown";
    };
    // 备份与恢复遇到重名会追加数字后缀，分类沿用原始文件名。
    let stem = stem
        .strip_suffix(')')
        .and_then(|s| s.rsplit_once(" ("))
        .filter(|(_, n)| n.parse::<u16>().is_ok())
        .map_or(stem, |(base, _)| base);
    let stem = stem.to_ascii_lowercase();
    if matches!(
        stem.as_str(),
        "autosave" | "old_autosave" | "older_autosave" | "oldautosave" | "olderautosave"
    ) || stem.strip_prefix("autosave").is_some_and(|tail| {
        tail.chars().any(|c| c.is_ascii_digit())
            && tail
                .chars()
                .all(|c| c.is_ascii_digit() || "_.- ".contains(c))
    }) {
        "auto"
    } else if stem.contains("autosave") || stem.contains("ironman") || stem.contains("quicksave") {
        "unknown"
    } else {
        "manual"
    }
}

fn revision(info: &fs::Metadata) -> String {
    format!("{}:{}", info.len(), modified(info).as_nanos())
}

// 只允许一层战役目录，拒绝链接、Windows 联接点和相对路径。
fn campaign_dir(root: &Path, name: &str, create: bool) -> Option<PathBuf> {
    if name.contains(['/', char::from(92), ':'])
        || !matches!(Path::new(name).components().next(),Some(Component::Normal(part)) if part==name)
    {
        return None;
    }
    let path = root.join(name);
    if create && !path.try_exists().ok()? {
        fs::create_dir(&path).ok()?;
    }
    let meta = fs::symlink_metadata(&path).ok()?;
    #[cfg(windows)]
    if std::os::windows::fs::MetadataExt::file_attributes(&meta) & 0x400 != 0 {
        return None;
    }
    meta.is_dir().then_some(path)
}

fn is_cities_save(file: impl Read, file_size: u64) -> io::Result<bool> {
    // 地图和资产也使用 .crp。只读包目录的类型与范围，不解包存档数据。
    let mut header = Vec::new();
    file.take(64 * 1024).read_to_end(&mut header)?;
    Ok(cities_save_entry(&header, file_size).unwrap_or(false))
}

fn cities_save_entry(header: &[u8], file_size: u64) -> Option<bool> {
    let mut fields = header.strip_prefix(b"CRAP")?.get(2..)?;
    skip_crp_string(&mut fields)?; // 包名
    skip_crp_string(&mut fields)?; // 作者
    fields = fields.get(4..)?;
    skip_crp_string(&mut fields)?; // 主条目名
    let count = u32::from_le_bytes(read_crp_field(&mut fields)?);
    let data_offset = u64::from_le_bytes(read_crp_field(&mut fields)?);
    let table_size = data_offset.checked_sub((header.len() - fields.len()) as u64)?;
    let data_size = file_size.checked_sub(data_offset)?;
    fields = &fields[..fields.len().min(usize::try_from(table_size).ok()?)];
    let mut has_save = false;
    for _ in 0..count {
        skip_crp_string(&mut fields)?;
        skip_crp_string(&mut fields)?;
        let kind = u32::from_le_bytes(read_crp_field(&mut fields)?);
        let offset = u64::from_le_bytes(read_crp_field(&mut fields)?);
        let size = u64::from_le_bytes(read_crp_field(&mut fields)?);
        if offset.checked_add(size)? > data_size {
            return None;
        }
        has_save |= kind == 101 && size > 0;
    }
    Some(has_save)
}

fn read_crp_field<const N: usize>(fields: &mut &[u8]) -> Option<[u8; N]> {
    let mut bytes = [0; N];
    fields.read_exact(&mut bytes).ok()?;
    Some(bytes)
}

fn skip_crp_string(fields: &mut &[u8]) -> Option<()> {
    // .NET BinaryWriter 用 7 位变长整数记录 UTF-8 的字节数。
    let mut length = 0usize;
    for shift in (0..35).step_by(7) {
        let [byte] = read_crp_field(fields)?;
        length |= usize::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            *fields = fields.get(length..)?;
            return Some(());
        }
    }
    None
}

fn read_header(path: &Path, extension: &str, entry: &mut SaveFile) {
    let Ok(mut file) = File::open(path) else {
        return;
    };
    let mut bytes = Vec::new();
    if (&mut file).take(32 * 1024).read_to_end(&mut bytes).is_err() {
        return;
    }
    if matches!(extension, "eu4" | "sav") && bytes.starts_with(b"PK") {
        let Ok(mut archive) = zip::ZipArchive::new(file) else {
            return;
        };
        let Ok(meta) = archive.by_name("meta") else {
            return;
        };
        bytes.clear();
        if meta.take(32 * 1024).read_to_end(&mut bytes).is_err() {
            return;
        }
    }
    if !match extension {
        "hoi4" => bytes.starts_with(b"HOI4txt"),
        "eu4" => bytes.starts_with(b"EU4txt"),
        "sav" => std::str::from_utf8(&bytes).is_ok() && !bytes.contains(&0),
        _ => false,
    } {
        return;
    }
    for line in String::from_utf8_lossy(&bytes).lines() {
        if line.starts_with([' ', '\t', '}']) {
            break;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let value = value.trim().trim_matches('"');
        if value.is_empty() || value.len() > 80 || value.contains(['{', '}']) {
            continue;
        }
        match key.trim() {
            "autosave" | "is_autosave" if value == "yes" => entry.save_type = "auto",
            "autosave" | "is_autosave" if value == "no" => entry.save_type = "manual",
            "date" => entry.date = Some(value.into()),
            "name" if extension == "sav" => entry.country = Some(value.into()),
            "player" if extension != "sav" => entry.country = Some(value.into()),
            "version" => entry.version = Some(value.into()),
            _ => {}
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GameInstallation {
    game_id: String,
    raw_version: Option<String>,
    dist_platform: Option<String>,
    game_data_path: String,
}

impl GameInstallation {
    fn read(executable_path: &str) -> Option<Self> {
        let path = Path::new(executable_path)
            .parent()?
            .join("launcher-settings.json");
        read_small_json(&path, 128 * 1024)
    }

    fn user_directory(&self, documents_dir: &Path) -> Option<PathBuf> {
        let path = if let Some(path) = self.game_data_path.strip_prefix("%USER_DOCUMENTS%/") {
            if !Path::new(path)
                .components()
                .all(|part| matches!(part, Component::Normal(_)))
            {
                return None;
            }
            documents_dir.join(path)
        } else {
            PathBuf::from(&self.game_data_path)
        };
        path.is_absolute().then_some(path)
    }
}

fn read_small_json<T: serde::de::DeserializeOwned>(path: &Path, limit: u64) -> Option<T> {
    let file = File::open(path).ok()?;
    if file.metadata().ok()?.len() > limit {
        return None;
    }
    serde_json::from_reader(file.take(limit)).ok()
}

#[derive(Deserialize)]
struct ContinueFile {
    filename: String,
    title: String,
    is_remote: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ResumeSave {
    pub(crate) name: String,
    pub(crate) revision: String,
    title: String,
    modified_at: u64,
}

#[derive(Deserialize)]
pub(crate) struct ResumeRequest {
    pub(crate) name: String,
    pub(crate) revision: String,
}

/// 返回当前游戏实际记录的本地目标。没有验证过的版本、云档或缺档时隐藏继续入口。
pub(crate) fn resume_target(
    executable_path: &str,
    arguments: Option<&str>,
    documents_dir: &Path,
) -> Option<ResumeSave> {
    if !cfg!(target_os = "windows") || arguments.is_some_and(|args| !args.trim().is_empty()) {
        return None;
    }
    let executable = Path::new(executable_path);
    if !executable.is_file() || !executable.file_name()?.eq_ignore_ascii_case("hoi4.exe") {
        return None;
    }
    let install = GameInstallation::read(executable_path)?;
    if install.dist_platform.as_deref() != Some("steam")
        || install.game_id != "hoi4"
        || install.raw_version.as_deref() != Some("1.20.2.1")
    {
        return None;
    }
    let user_dir = install.user_directory(documents_dir)?;
    let folders = SaveFolders::for_app(executable_path, documents_dir).ok()??;
    if folders.directory != folders.default_dir {
        return None;
    }
    let record: ContinueFile = read_small_json(&user_dir.join("continue_game.json"), 16 * 1024)?;
    if record.is_remote {
        return None;
    }
    let path = folders.child(&folders.directory, &record.filename)?;
    let meta = fs::symlink_metadata(&path).ok()?;
    if !meta.is_file() || meta.len() == 0 {
        return None;
    }
    let mut header = [0; 7];
    File::open(&path).ok()?.read_exact(&mut header).ok()?;
    if !matches!(&header, b"HOI4bin" | b"HOI4txt") {
        return None;
    }
    Some(ResumeSave {
        name: record.filename,
        revision: file_revision(&path, &meta),
        title: record.title.chars().take(160).collect(),
        modified_at: modified(&meta).as_millis() as u64,
    })
}

#[test]
fn cities_saves_filter_packages_and_preserve_backups() {
    let root = tempfile::tempdir().unwrap();
    let directory = root.path().join("Saves");
    fs::create_dir(&directory).unwrap();
    let msl_dir = root.path().join("msl/saves/cities_skylines");
    let mut folders = SaveFolders {
        settings_path: msl_dir.join("library.json"),
        default_dir: directory.clone(),
        directory: directory.clone(),
        backups_dir: msl_dir.join("backups"),
        extension: "crp",
    };
    let package = |kind: u32| {
        let mut bytes = b"CRAP\x0d\0\x01a\0\0\0\0\0\x01a".to_vec();
        bytes.extend(1u32.to_le_bytes());
        let data_offset = bytes.len() as u64 + 8 + 3 + 4 + 8 + 8;
        bytes.extend(data_offset.to_le_bytes());
        bytes.extend(b"\x01a\0");
        bytes.extend(kind.to_le_bytes());
        bytes.extend(0u64.to_le_bytes());
        bytes.extend(3u64.to_le_bytes());
        bytes.extend(b"abc");
        bytes
    };
    let save = package(101);
    let source = root.path().join("港湾.CRP");
    let asset = root.path().join("asset.crp");
    fs::write(&source, &save).unwrap();
    fs::write(&asset, package(103)).unwrap();
    assert!(folders.copy(&asset, Destination::Library).is_err());
    assert!(!directory.join("asset.crp").exists());
    fs::copy(&asset, directory.join("asset.crp")).unwrap();
    fs::write(directory.join("truncated.crp"), &save[..save.len() - 1]).unwrap();
    folders.copy(&source, Destination::Library).unwrap();

    let library = folders.list(true).unwrap();
    assert_eq!(library.files.len(), 1);
    let file = &library.files[0];
    assert_eq!(file.name, "港湾.CRP");
    assert_eq!(file.bytes, save.len() as u64);
    assert!(file.date.is_none());
    assert!(folders
        .checked(false, "../港湾.CRP", &file.revision)
        .is_err());
    folders
        .edit_local(&file.name, &file.revision, "海滨", true)
        .unwrap();
    assert!(folders.checked(false, &file.name, &file.revision).is_err());
    let renamed = folders.list(false).unwrap().files.remove(0);
    assert_eq!(renamed.name, "海滨.crp");
    folders
        .delete_local(&renamed.name, &renamed.revision)
        .unwrap();
    assert!(folders.list(false).unwrap().files.is_empty());
    let backup = folders.list(false).unwrap().backups.remove(0);
    let backup_path = folders
        .checked(true, &backup.name, &backup.revision)
        .unwrap();
    folders.copy(&backup_path, Destination::Library).unwrap();
    folders.copy(&backup_path, Destination::Library).unwrap();
    assert_eq!(fs::read(directory.join("海滨 (1).crp")).unwrap(), save);
    assert_eq!(fs::read(&backup_path).unwrap(), save);

    let user_dir = root.path().join("userdata/123");
    let cloud_dir = user_dir.join("255710/remote");
    fs::create_dir_all(&cloud_dir).unwrap();
    fs::write(cloud_dir.join("海滨.crp"), &save).unwrap();
    fs::copy(&asset, cloud_dir.join("asset.crp")).unwrap();
    let cloud = folders.cloud_folders_in(&user_dir).unwrap().unwrap();
    assert_eq!(cloud.directory, cloud_dir);
    let files = cloud.scan(&cloud.directory, true).unwrap();
    assert_eq!(files.len(), 1);
    let file = &files[0];
    let path = cloud.checked(false, &file.name, &file.revision).unwrap();
    folders
        .copy(&path, Destination::Cloud(&cloud.directory))
        .unwrap();
    assert_eq!(fs::read(directory.join("海滨 (2).crp")).unwrap(), save);
    let export_dir = root.path().join("export");
    fs::create_dir(&export_dir).unwrap();
    folders
        .copy(&path, Destination::ExportDirectory(&export_dir))
        .unwrap();
    assert_eq!(fs::read(export_dir.join("海滨.crp")).unwrap(), save);
    assert_eq!(fs::read(path).unwrap(), save);

    let detected = SaveFolders::for_app("Cities.exe", root.path())
        .unwrap()
        .unwrap();
    assert_eq!(detected.extension(), "crp");
    assert!(detected
        .default_dir
        .ends_with("Colossal Order/Cities_Skylines/Saves"));
    assert!(detected
        .backups_dir
        .ends_with("saves/cities_skylines/backups"));
    assert!(SaveFolders::for_app("Cities2.exe", root.path())
        .unwrap()
        .is_none());
    let custom = root.path().join("custom");
    fs::create_dir(&custom).unwrap();
    folders.set_directory(Some(custom.clone())).unwrap();
    assert_eq!(folders.directory, custom.canonicalize().unwrap());
    folders.set_directory(None).unwrap();
    assert_eq!(folders.directory, directory);
}

#[test]
fn copies_preserve_source_and_existing_files() {
    let root = tempfile::tempdir().unwrap();
    let directory = root.path().join("save games");
    fs::create_dir(&directory).unwrap();
    let folders = SaveFolders {
        settings_path: root.path().join("library.json"),
        default_dir: directory.clone(),
        directory: directory.clone(),
        backups_dir: root.path().join("backups"),
        extension: "hoi4",
    };
    let original = directory.join("campaign.hoi4");
    fs::write(&original, b"HOI4txt\ndate=\"1939.1.1\"\nplayer=\"GER\"\n").unwrap();
    let files = folders.list(true).unwrap().files;
    assert_eq!(files[0].country.as_deref(), Some("GER"));
    let source = folders
        .checked(false, "campaign.hoi4", &files[0].revision)
        .unwrap();
    folders.copy(&source, Destination::Backup).unwrap();
    fs::write(&original, "new state").unwrap();
    assert!(folders
        .checked(false, "campaign.hoi4", &files[0].revision)
        .is_err());
    assert!(folders.checked(false, "../campaign.hoi4", "").is_err());
    folders
        .copy(
            &folders.backups_dir.join("campaign.hoi4"),
            Destination::Library,
        )
        .unwrap();
    assert_eq!(fs::read_to_string(original).unwrap(), "new state");
    assert!(fs::read_to_string(directory.join("campaign (1).hoi4"))
        .unwrap()
        .starts_with("HOI4txt"));
}

#[test]
fn campaign_archives_are_scoped_and_preserve_their_folder() {
    use std::io::Write;
    let root = tempfile::tempdir().unwrap();
    let directory = root.path().join("saves");
    let folder = directory.join("empire");
    fs::create_dir_all(&folder).unwrap();
    let mut folders = SaveFolders {
        settings_path: root.path().join("library.json"),
        default_dir: directory.clone(),
        directory: directory.clone(),
        backups_dir: root.path().join("backup"),
        extension: "sav",
    };
    let write_meta = |path: &Path, content: &str| {
        let mut zip = zip::ZipWriter::new(File::create(path).unwrap());
        zip.start_file("meta", zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(content.as_bytes()).unwrap();
        zip.finish().unwrap();
    };
    let original = folder.join("auto.sav");
    write_meta(&original, "name=\"Earth\"\ndate=\"2202.1.1\"");
    let file = folders.list(true).unwrap().files.remove(0);
    assert_eq!(file.name, "empire/auto.sav");
    assert_eq!(file.country.as_deref(), Some("Earth"));
    assert!(folders
        .checked(false, "../auto.sav", &file.revision)
        .is_err());
    assert!(folders
        .checked(false, "empire/../auto.sav", &file.revision)
        .is_err());
    let checked = folders.checked(false, &file.name, &file.revision).unwrap();
    folders.copy(&checked, Destination::Backup).unwrap();
    let backup = folders.list(false).unwrap().backups.remove(0);
    let copy = folders
        .checked(true, &backup.name, &backup.revision)
        .unwrap();
    folders.copy(&copy, Destination::Library).unwrap();
    assert!(folder.join("auto (1).sav").is_file());
    folders.extension = "eu4";
    write_meta(
        &directory.join("test.eu4"),
        "EU4txt\nplayer=\"FRA\"\ndate=1500.1.1",
    );
    let eu4 = folders.list(true).unwrap().files.remove(0);
    assert_eq!(eu4.country.as_deref(), Some("FRA"));
    assert_eq!(eu4.date.as_deref(), Some("1500.1.1"));
}

#[test]
fn edits_preserve_backups_and_reject_conflicts() {
    let root = tempfile::tempdir().unwrap();
    let directory = root.path().join("local");
    fs::create_dir(&directory).unwrap();
    let folders = SaveFolders {
        settings_path: root.path().join("library.json"),
        default_dir: directory.clone(),
        directory: directory.clone(),
        backups_dir: root.path().join("backups"),
        extension: "hoi4",
    };
    let file = "autosave.hoi4";
    fs::write(directory.join(file), b"HOI4txt").unwrap();
    let files = folders.scan(&directory, true).unwrap();
    assert_eq!(files[0].save_type, "auto");
    assert_eq!(save_type("autosave_2210.01.01.sav"), "auto");
    assert_eq!(save_type("campaign.eu4"), "manual");
    assert_eq!(save_type("autosave (1).hoi4"), "auto");
    let cloud = SaveFolders {
        directory: root.path().join("cloud"),
        ..folders.clone()
    };
    fs::create_dir(&cloud.directory).unwrap();
    fs::write(cloud.directory.join(file), b"HOI4txt\nautosave=no").unwrap();
    let cached = cloud.scan(&cloud.directory, true).unwrap();
    assert_eq!(cached[0].save_type, "manual");
    assert!(cloud.checked(false, file, &files[0].revision).is_err());
    let source = cloud.checked(false, file, &cached[0].revision).unwrap();
    folders
        .copy(&source, Destination::Cloud(&cloud.directory))
        .unwrap();
    assert_eq!(fs::read(directory.join(file)).unwrap(), b"HOI4txt");
    assert!(directory.join("autosave (1).hoi4").exists());
    let export_dir = root.path().join("export");
    fs::create_dir(&export_dir).unwrap();
    fs::write(export_dir.join(file), b"existing").unwrap();
    folders
        .copy(
            &directory.join(file),
            Destination::ExportDirectory(&export_dir),
        )
        .unwrap();
    assert_eq!(fs::read(export_dir.join(file)).unwrap(), b"existing");
    assert!(export_dir.join("autosave (1).hoi4").exists());
    let rev = &files[0].revision;
    assert!(folders.recycle_backup(file, rev).is_err());
    assert!(folders.edit_local(file, rev, "../escape", true).is_err());
    folders.edit_local(file, rev, "copy", false).unwrap();
    assert_eq!(
        folders.edit_local(file, rev, "copy", true).unwrap_err(),
        EXISTS
    );
    folders.edit_local(file, rev, "renamed", true).unwrap();
    assert!(!directory.join(file).exists());
    assert!(folders.delete_local("renamed.hoi4", rev).is_err());
    let files = folders.scan(&directory, false).unwrap();
    let entry = files.iter().find(|f| f.name == "renamed.hoi4").unwrap();
    fs::write(&folders.backups_dir, b"blocked").unwrap();
    assert!(folders.delete_local(&entry.name, &entry.revision).is_err());
    assert!(directory.join(&entry.name).exists());
    fs::remove_file(&folders.backups_dir).unwrap();
    folders.delete_local(&entry.name, &entry.revision).unwrap();
    assert!(!directory.join(&entry.name).exists());
    assert_eq!(
        fs::read(folders.backups_dir.join(&entry.name)).unwrap(),
        b"HOI4txt"
    );
}
