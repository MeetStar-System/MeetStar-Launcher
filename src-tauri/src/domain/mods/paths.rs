//! Windows 与 macOS 的 Paradox 模组目录。只登记系统选择器返回的目录。
//! 额外来源仅读取，注册文件始终留在游戏默认目录，以保持整合包和加载顺序中的引用。

use super::{adapters::Profile, descriptor, import, paradox, Entry};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs, io,
    path::{Path, PathBuf},
};

mod migration;

const INVALID: &str = "MOD_PATH_INVALID:";
const CHANGED: &str = "MOD_PATH_CHANGED:";
const SPACE: &str = "MOD_PATH_SPACE:";
const RECOVERY: &str = "MOD_PATH_RECOVERY:";

fn io_error(e: impl std::fmt::Display) -> String {
    format!("MOD_IO: {e}")
}

#[derive(Default, Serialize, Deserialize, Clone)]
pub(super) struct Directories {
    roots: Vec<PathBuf>,
    install: Option<PathBuf>,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
/// 路径操作。除原生选择器以外，路径必须来自当前游戏的目录列表。
pub(crate) enum Action {
    List,
    Add,
    Open {
        path: PathBuf,
    },
    Remove {
        path: PathBuf,
    },
    Preview {
        target: Option<PathBuf>,
    },
    Migrate {
        target: Option<PathBuf>,
        token: String,
    },
}

/// 当前来源、扫描结果和待确认的迁移清单。扫描失败时数量为空。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct State {
    default_dir: PathBuf,
    workshop: Vec<PathBuf>,
    directories: Directories,
    warnings: Vec<String>,
    count: Option<usize>,
    preview: Option<migration::Preview>,
}

fn config_path(game_dir: &Path) -> PathBuf {
    #[cfg(test)]
    let root = game_dir.to_owned();
    #[cfg(not(test))]
    let root = crate::domain::config::default_directory();
    root.join("mod-paths").join(format!(
        "{:x}.json",
        Sha256::digest(game_dir.as_os_str().as_encoded_bytes())
    ))
}

fn persist(game_dir: &Path, dirs: &Directories) -> Result<(), String> {
    super::atomic_write(
        &config_path(game_dir),
        &serde_json::to_vec(dirs).map_err(io_error)?,
    )
    .map_err(io_error)
}

/// 缺少配置时沿用默认目录，读取失败由调用方提示。
pub(super) fn load(game_dir: &Path) -> Result<Directories, String> {
    let bytes = match fs::read(config_path(game_dir)) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Directories::default()),
        Err(e) => return Err(io_error(e)),
    };
    let dirs: Directories = serde_json::from_slice(&bytes).map_err(io_error)?;
    if dirs.roots.len() > 32
        || dirs
            .roots
            .iter()
            .any(|p| !p.is_absolute() || p.parent().is_none())
        || dirs
            .install
            .as_ref()
            .is_some_and(|p| !dirs.roots.contains(p))
    {
        return Err(INVALID.into());
    }
    Ok(dirs)
}

fn normal(path: &Path) -> Result<PathBuf, String> {
    let path = path.canonicalize().map_err(io_error)?;
    Ok(PathBuf::from(reference(Path::new(""), &path)?))
}

/// 默认目录使用游戏相对路径，其他目录使用游戏可读的绝对路径。拒绝无法安全引用的名称。
pub(super) fn reference(game_dir: &Path, path: &Path) -> Result<String, String> {
    let path = if path.parent() == Some(&game_dir.join("mod")) {
        path.strip_prefix(game_dir).map_err(io_error)?
    } else {
        path
    };
    let value = path.to_str().ok_or(INVALID)?;
    if value.contains(['"', '\n', '\r']) {
        return Err(INVALID.into());
    }
    Ok(if let Some(rest) = value.strip_prefix(r"\\?\UNC\") {
        format!("//{}", rest.replace('\\', "/"))
    } else {
        value
            .strip_prefix(r"\\?\")
            .unwrap_or(value)
            .replace('\\', "/")
    })
}

/// 额外监听目录与扫描共用路径校验，忽略当前不可访问的来源。
pub(super) fn watch_roots(game_dir: &Path) -> Result<Vec<PathBuf>, String> {
    Ok(load(game_dir)?
        .roots
        .into_iter()
        .filter(|path| checked_root(path).is_ok())
        .collect())
}

fn checked_root(path: &Path) -> Result<(), String> {
    if !path.is_absolute()
        || path.as_os_str().len() > 4096
        || path.parent().is_none()
        || !path.is_dir()
        || import::is_link(&fs::symlink_metadata(path).map_err(io_error)?)
        || normal(path)? != path
        || path
            .components()
            .any(|part| part.as_os_str().eq_ignore_ascii_case("workshop"))
    {
        return Err(INVALID.into());
    }
    Ok(())
}

fn location(game_dir: &Path, root: Option<&Path>) -> Result<PathBuf, String> {
    let dir = match root {
        None => game_dir.join("mod"),
        Some(root) => {
            checked_root(root)?;
            root.join(format!(
                "MSL-{}",
                game_dir
                    .file_name()
                    .ok_or(INVALID)?
                    .to_str()
                    .ok_or(INVALID)?
            ))
        }
    };
    if dir.try_exists().map_err(io_error)?
        && (!dir.is_dir() || import::is_link(&fs::symlink_metadata(&dir).map_err(io_error)?))
    {
        return Err(INVALID.into());
    }
    Ok(dir)
}

/// 安装前重查目录，磁盘离线或被替换为链接时拒绝写入。
pub(super) fn install_dir(game_dir: &Path) -> Result<PathBuf, String> {
    let dir = location(game_dir, load(game_dir)?.install.as_deref())?;
    fs::create_dir_all(&dir).map_err(io_error)?;
    Ok(dir)
}

fn external(root: &Path, path: &Path) -> Result<Entry, String> {
    if import::is_link(&fs::symlink_metadata(path).map_err(io_error)?) {
        return Err(INVALID.into());
    }
    let (file, content) = if path.is_dir() {
        (path.join("descriptor.mod"), Some(path.to_owned()))
    } else {
        (path.to_owned(), None)
    };
    let meta = fs::symlink_metadata(&file).map_err(io_error)?;
    if import::is_link(&meta) || !meta.is_file() {
        return Err(INVALID.into());
    }
    let (_, details) = descriptor::read_details(&file)?;
    let fields = &details.fields;
    let (key, content) = match content {
        Some(dir) => ("path", dir),
        None => {
            let key = if fields.contains_key("path") {
                "path"
            } else {
                "archive"
            };
            let value = Path::new(fields.get(key).ok_or(INVALID)?);
            (key, root.join(value.strip_prefix("mod").unwrap_or(value)))
        }
    };
    if import::is_link(&fs::symlink_metadata(&content).map_err(io_error)?) {
        return Err(INVALID.into());
    }
    let content = normal(&content)?;
    if content.parent() != Some(root)
        || (key == "path" && !content.is_dir())
        || (key == "archive"
            && (!content.is_file()
                || !content
                    .extension()
                    .is_some_and(|s| s.eq_ignore_ascii_case("zip"))))
    {
        return Err(INVALID.into());
    }
    let absolute = reference(Path::new(""), &content)?;
    let file_name = format!("msl_external_{:x}.mod", Sha256::digest(absolute.as_bytes()));
    let name = content
        .file_name()
        .ok_or(INVALID)?
        .to_str()
        .ok_or(INVALID)?;
    Ok(Entry {
        info: paradox::info(
            format!("local:{file_name}"),
            fields,
            name,
            "local",
            true,
            Some(&content),
        ),
        reference: format!("mod/{file_name}"),
        generated: Some(format!("{}\n{key}=\"{absolute}\"\n", details.portable_text)),
        content: Some(content),
        details,
    })
}

/// 扫描用户登记的外部来源，单个目录或描述文件损坏时保留其他结果和警告。
pub(super) fn scan_extra(
    game_dir: &Path,
    entries: &mut Vec<Entry>,
    warnings: &mut Vec<String>,
) -> Result<(), String> {
    let dirs = load(game_dir)?;
    if dirs.roots.is_empty() {
        return Ok(());
    }
    let mut seen: HashSet<_> = entries
        .iter()
        .filter_map(|e| e.content.as_ref()?.canonicalize().ok())
        .collect();
    for root in dirs.roots {
        let paths = match checked_root(&root).and_then(|_| paradox::children(&root)) {
            Ok(paths) => paths,
            Err(e) => {
                warnings.push(format!("{}: {e}", root.display()));
                continue;
            }
        };
        for path in paths {
            if !(path.is_file()
                && path
                    .extension()
                    .is_some_and(|s| s.eq_ignore_ascii_case("mod"))
                || path.is_dir() && path.join("descriptor.mod").is_file())
            {
                continue;
            }
            match external(&root, &path) {
                Ok(entry) => {
                    if seen.insert(
                        entry
                            .content
                            .as_ref()
                            .ok_or(INVALID)?
                            .canonicalize()
                            .map_err(io_error)?,
                    ) {
                        entries.push(entry);
                    }
                }
                Err(e) => warnings.push(format!("{}: {e}", path.display())),
            }
        }
    }
    Ok(())
}

/// 在库锁内核对已登记目录及预览。失败时保留原配置，界面重新读取。
pub(crate) fn execute(
    profile: Profile,
    game_dir: &Path,
    action: Action,
    picked: Option<PathBuf>,
    progress: impl Fn(u64),
) -> Result<State, String> {
    let mut directories = load(game_dir)?;
    let default_dir = game_dir.join("mod");
    let workshop = paradox::workshop_dirs(profile)
        .into_iter()
        .filter(|p| p.is_dir())
        .collect::<Vec<_>>();
    let mut preview = None;
    let mut warnings = Vec::new();
    match action {
        Action::List => {}
        Action::Open { path } => {
            if path != default_dir
                && !directories.roots.contains(&path)
                && !workshop.contains(&path)
            {
                return Err(INVALID.into());
            }
            super::files::open_directory(&path)?;
        }
        Action::Add => {
            if let Some(path) = picked {
                if !path.is_absolute()
                    || import::is_link(&fs::symlink_metadata(&path).map_err(io_error)?)
                {
                    return Err(INVALID.into());
                }
                let root = normal(&path)?;
                checked_root(&root)?;
                let game = if game_dir.is_dir() {
                    normal(game_dir)?
                } else {
                    game_dir.to_owned()
                };
                if directories.roots.len() >= 32
                    || directories
                        .roots
                        .iter()
                        .chain([&game])
                        .chain(&workshop)
                        .any(|other| root.starts_with(other) || other.starts_with(&root))
                {
                    return Err(INVALID.into());
                }
                directories.roots.push(root);
                persist(game_dir, &directories)?;
            }
        }
        Action::Remove { path } => {
            if directories.install.as_ref() == Some(&path) || !directories.roots.contains(&path) {
                return Err(INVALID.into());
            }
            directories.roots.retain(|p| p != &path);
            persist(game_dir, &directories)?;
        }
        Action::Preview { ref target } | Action::Migrate { ref target, .. } => {
            if *target == directories.install
                || target
                    .as_ref()
                    .is_some_and(|p| !directories.roots.contains(p))
            {
                return Err(INVALID.into());
            }
            let plan = migration::plan(game_dir, &directories, target.as_deref())?;
            if let Action::Migrate { ref token, .. } = action {
                if *token != plan.preview.token {
                    return Err(CHANGED.into());
                }
                directories.install = target.clone();
                migration::commit(
                    plan,
                    progress,
                    || persist(game_dir, &directories),
                    &mut warnings,
                )?;
            } else {
                preview = Some(plan.preview)
            }
        }
    }
    let count = match paradox::scan(profile, game_dir) {
        Ok((entries, issues)) => {
            warnings.extend(issues);
            Some(entries.len())
        }
        Err(e) => {
            warnings.push(e);
            None
        }
    };
    Ok(State {
        default_dir,
        workshop,
        directories,
        warnings,
        count,
        preview,
    })
}

#[cfg(test)]
mod tests {
    use super::super::adapters::HOI4;
    use super::*;

    fn setup() -> (tempfile::TempDir, PathBuf, PathBuf, Directories) {
        let tmp = tempfile::tempdir().unwrap();
        let game = HOI4.data_dir(tmp.path());
        let default = game.join("mod");
        let extra = tmp.path().join("中文 mods");
        fs::create_dir_all(default.join("test")).unwrap();
        fs::create_dir(&extra).unwrap();
        fs::write(default.join("test/descriptor.mod"), "name=\"test\"").unwrap();
        fs::write(default.join("test/content"), b"abc").unwrap();
        fs::write(
            default.join("test.mod"),
            "name=\"test\" path=\"mod/test\" replace_path=\"map\"\n",
        )
        .unwrap();
        fs::write(
            game.join("dlc_load.json"),
            r#"{"enabled_mods":["mod/test.mod"],"disabled_dlcs":["keep"]}"#,
        )
        .unwrap();
        let root = normal(&extra).unwrap();
        (
            tmp,
            game,
            root.clone(),
            Directories {
                roots: vec![root],
                install: None,
            },
        )
    }

    #[test]
    fn moves_both_ways_and_keeps_references_and_new_imports() {
        let (tmp, game, root, mut dirs) = setup();
        let original = fs::read(game.join("mod/test.mod")).unwrap();
        let enabled = fs::read(game.join("dlc_load.json")).unwrap();
        let plan = migration::plan(&game, &dirs, Some(&root)).unwrap();
        dirs.install = Some(root);
        let copied = std::cell::Cell::new(0);
        migration::commit(
            plan,
            |n| copied.set(n),
            || persist(&game, &dirs),
            &mut vec![],
        )
        .unwrap();
        assert!(copied.get() > 0);
        let target = install_dir(&game).unwrap();
        assert!(!game.join("mod/test").exists());
        assert_eq!(fs::read(target.join("test/content")).unwrap(), b"abc");
        assert!(paradox::scan(HOI4, &game)
            .unwrap()
            .0
            .iter()
            .any(|e| e.info.id == "local:test.mod" && e.info.is_available));
        let source = tmp.path().join("sample");
        fs::create_dir(&source).unwrap();
        fs::write(source.join("descriptor.mod"), "name=\"new\"").unwrap();
        import::install(&game, &source, None, None).unwrap();
        assert!(target.join("msl_local_sample").exists());
        let plan = migration::plan(&game, &dirs, None).unwrap();
        dirs.install = None;
        migration::commit(plan, |_| {}, || persist(&game, &dirs), &mut vec![]).unwrap();
        assert_eq!(fs::read(game.join("mod/test.mod")).unwrap(), original);
        assert_eq!(fs::read(game.join("dlc_load.json")).unwrap(), enabled);
        assert!(game.join("mod/msl_local_sample/descriptor.mod").exists());
        assert!(!target.join("test").exists());
    }

    #[test]
    fn failed_save_and_insufficient_space_preserve_source() {
        let (_tmp, game, root, dirs) = setup();
        let mut plan = migration::plan(&game, &dirs, Some(&root)).unwrap();
        plan.preview.available = 0;
        assert_eq!(
            migration::commit(plan, |_| {}, || panic!(), &mut vec![]).unwrap_err(),
            SPACE
        );
        let plan = migration::plan(&game, &dirs, Some(&root)).unwrap();
        let original = fs::read(game.join("mod/test.mod")).unwrap();
        assert_eq!(
            migration::commit(plan, |_| {}, || Err("disk".into()), &mut vec![]).unwrap_err(),
            "disk"
        );
        assert_eq!(fs::read(game.join("mod/test.mod")).unwrap(), original);
        assert!(game.join("mod/test/content").exists());
        let dest = location(&game, Some(&root)).unwrap().join("test");
        assert!(!dest.exists());
        fs::create_dir(dest).unwrap();
        assert!(migration::plan(&game, &dirs, Some(&root)).is_err());
    }

    #[test]
    fn extra_source_is_deduplicated_and_removal_preserves_registered_mod() {
        let (_tmp, game, root, dirs) = setup();
        persist(&game, &dirs).unwrap();
        fs::create_dir(root.join("local")).unwrap();
        fs::write(root.join("local/descriptor.mod"), "name=\"extra\"").unwrap();
        fs::write(root.join("local.mod"), "name=\"extra\" path=\"local\"").unwrap();
        let (entries, _) = paradox::scan(HOI4, &game).unwrap();
        let external: Vec<_> = entries.iter().filter(|e| e.info.name == "extra").collect();
        assert_eq!(external.len(), 1);
        let entry = external[0];
        paradox::write_selection(
            &game,
            std::slice::from_ref(&entry.reference),
            &[entry],
            None,
        )
        .unwrap();
        execute(
            HOI4,
            &game,
            Action::Remove { path: root.clone() },
            None,
            |_| {},
        )
        .unwrap();
        assert!(root.join("local/descriptor.mod").exists());
        assert!(paradox::scan(HOI4, &game)
            .unwrap()
            .0
            .iter()
            .any(|e| e.info.id == entry.info.id && e.info.is_available));
    }

    #[test]
    fn rejects_stale_confirmation_and_overlapping_roots() {
        let (_tmp, game, root, dirs) = setup();
        persist(&game, &dirs).unwrap();
        let nested = root.join("nested");
        fs::create_dir(&nested).unwrap();
        for path in [&root, &nested, &game] {
            assert!(
                matches!(execute(HOI4,&game,Action::Add,Some(path.clone()),|_|{}),Err(e) if e==INVALID)
            );
        }
        let target = Some(root.clone());
        let token = migration::plan(&game, &dirs, target.as_deref())
            .unwrap()
            .preview
            .token;
        fs::write(game.join("mod/test/content"), "changed").unwrap();
        assert!(
            matches!(execute(HOI4,&game,Action::Migrate{target,token},None,|_|{}),Err(e) if e==CHANGED)
        );
        assert_eq!(fs::read(game.join("mod/test/content")).unwrap(), b"changed");
        assert!(load(&game).unwrap().install.is_none());
        fs::rename(&root, root.with_file_name("offline")).unwrap();
        let (entries, warnings) = paradox::scan(HOI4, &game).unwrap();
        assert!(!warnings.is_empty());
        assert!(entries.iter().any(|e| e.info.id == "local:test.mod"));
    }

    #[test]
    fn archive_and_local_folder_roll_back_together_while_workshop_stays_put() {
        let (_tmp, game, root, dirs) = setup();
        let mods = game.join("mod");
        let text = "name=archive archive=\"mod/archive.zip\"";
        fs::write(mods.join("archive.mod"), text).unwrap();
        fs::write(mods.join("archive.zip"), b"zip").unwrap();
        fs::write(
            mods.join("ugc_42.mod"),
            "name=steam remote_file_id=42 path=\"mod/steam\"",
        )
        .unwrap();
        let plan = migration::plan(&game, &dirs, Some(&root)).unwrap();
        let target = location(&game, Some(&root)).unwrap();
        let result = migration::commit(
            plan,
            |_| {},
            || {
                assert!(target.join("test/content").exists());
                assert_eq!(fs::read(target.join("archive.zip")).unwrap(), b"zip");
                Err("rollback".into())
            },
            &mut vec![],
        );
        assert_eq!(result.unwrap_err(), "rollback");
        assert_eq!(fs::read_to_string(mods.join("archive.mod")).unwrap(), text);
        assert_eq!(fs::read(mods.join("archive.zip")).unwrap(), b"zip");
        assert!(mods.join("test/content").is_file());
        assert_eq!(fs::read_dir(target).unwrap().count(), 0);
    }
}
