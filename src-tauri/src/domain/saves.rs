//! 从 Paradox 游戏存档目录读取文件。所有复制均先写临时文件，再以新名称发布。

use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{self, Read};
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
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SaveFile {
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

const CHANGED: &str = "SAVE_CHANGED: 存档已修改或移走，请刷新后重试";

impl SaveFolders {
    pub(crate) fn for_app(
        executable_path: &str,
        documents_dir: &Path,
    ) -> Result<Option<Self>, String> {
        let Some(kind @ mods::Kind::Paradox(profile)) = mods::game_kind(executable_path) else {
            return Ok(None);
        };
        let game = kind.storage_id();
        let extension = match game {
            "hoi4" => "hoi4",
            "eu4" => "eu4",
            "stellaris" => "sav",
            _ => return Ok(None),
        };
        let root_dir = config::default_directory().join("saves").join(game);
        let settings_path = root_dir.join("library.json");
        let settings: Settings = match fs::read(&settings_path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(save_io)?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => Settings::default(),
            Err(error) => return Err(save_io(error)),
        };
        let default_dir = GameInstallation::read(executable_path)
            .filter(|install| install.game_id == game)
            .and_then(|install| install.user_directory(documents_dir))
            .unwrap_or_else(|| profile.data_dir(documents_dir))
            .join("save games");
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

    pub(crate) fn list(&self, include_metadata: bool) -> Result<SaveLibrary, String> {
        Ok(SaveLibrary {
            is_custom: self.directory != self.default_dir,
            directory: self.directory.clone(),
            files: self.scan(&self.directory, include_metadata)?,
            backups: self.scan(&self.backups_dir, false)?,
        })
    }

    fn scan(&self, dir: &Path, include_metadata: bool) -> Result<Vec<SaveFile>, String> {
        let children = match fs::read_dir(dir) {
            Ok(children) => children,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(vec![]),
            Err(error) => return Err(save_io(error)),
        };
        let mut files = Vec::new();
        for entry in children {
            let entry = entry.map_err(save_io)?;
            let Some(name) = entry.file_name().into_string().ok() else {
                continue;
            };
            let Some(path) = self.child(dir, &name) else {
                continue;
            };
            let info = match fs::symlink_metadata(&path) {
                Ok(info) if info.is_file() => info,
                Ok(_) => continue,
                Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                Err(error) => return Err(save_io(error)),
            };
            let modified = modified(&info);
            files.push(SaveFile {
                name,
                revision: revision(&info),
                modified_at: modified.as_millis() as u64,
                bytes: info.len(),
                date: None,
                country: None,
                version: None,
            });
        }
        files.sort_unstable_by(|a, b| b.modified_at.cmp(&a.modified_at).then(a.name.cmp(&b.name)));
        if include_metadata && self.extension == "hoi4" {
            for file in &mut files {
                if let Ok(path) = self.checked(false, &file.name, &file.revision) {
                    read_hoi4_header(&path, file);
                }
            }
        }
        Ok(files)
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
        let path = self.child(dir, name).ok_or(CHANGED)?;
        let info = fs::symlink_metadata(&path).map_err(|_| CHANGED)?;
        if !info.is_file() || revision(&info) != expected {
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
            Destination::Library => (&self.directory as &Path, name, true),
            Destination::Backup => (&self.backups_dir as &Path, name, true),
            Destination::Export(path) if path.is_absolute() => (
                path.parent().ok_or_else(|| save_io("导出目录无效"))?,
                path.file_name()
                    .and_then(|part| part.to_str())
                    .ok_or_else(|| save_io("导出文件名无效"))?,
                false,
            ),
            Destination::Export(_) => return Err(save_io("导出目录无效")),
        };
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
    Backup,
    Export(&'a Path),
}

fn modified(info: &fs::Metadata) -> std::time::Duration {
    info.modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .unwrap_or_default()
}

fn revision(info: &fs::Metadata) -> String {
    format!("{}:{}", info.len(), modified(info).as_nanos())
}

fn read_hoi4_header(path: &Path, entry: &mut SaveFile) {
    let Ok(file) = File::open(path) else { return };
    let mut bytes = Vec::new();
    if file.take(32 * 1024).read_to_end(&mut bytes).is_err() || !bytes.starts_with(b"HOI4txt") {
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
            "date" => entry.date = Some(value.into()),
            "player" => entry.country = Some(value.into()),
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
        revision: revision(&meta),
        title: record.title.chars().take(160).collect(),
        modified_at: modified(&meta).as_millis() as u64,
    })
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
