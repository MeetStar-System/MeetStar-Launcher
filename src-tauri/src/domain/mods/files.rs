//! 模组文件操作只接受条目 ID，目标由宿主扫描确定。打开目录不执行模组文件。
use super::{installed, Library};
use std::path::Path;

/// 打开已有模组的内容目录，压缩包打开所在目录。条目缺失或文件管理器启动失败时向页面报错。
pub(crate) fn open_folder(
    lib: &Library,
    game: &str,
    documents: &Path,
    id: &str,
) -> Result<(), String> {
    let (_, _, entries, _) = installed(lib, game, documents)?;
    let path = entries
        .iter()
        .find(|e| e.info.id == id)
        .and_then(|e| e.content.as_deref())
        .ok_or("MOD_MISSING: 未找到模组内容")?;
    let dir = if path.is_file() {
        path.parent().ok_or("MOD_IO: 模组目录无效")?
    } else {
        path
    };
    open_directory(dir)
}

/// 打开绝对目录。目录缺失或系统文件管理器启动失败时返回错误。
pub(crate) fn open_directory(dir: &Path) -> Result<(), String> {
    if !dir.is_absolute() || !dir.is_dir() {
        return Err("MOD_IO: 模组目录无效".into());
    }
    #[cfg(target_os = "windows")]
    let program = "explorer.exe";
    #[cfg(target_os = "macos")]
    let program = "open";
    std::process::Command::new(program)
        .arg(dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("MOD_IO: {e}"))
}

use super::{cs, import, manifest, paradox, AppliedConfig, Entry, Kind};
use std::{fs, path::PathBuf};

const PROTECTED: &str = "MOD_PROTECTED: 模组文件不在独立的本地目录中";
const STALE: &str = "MOD_INVALID: 启用列表已改变，请刷新后重试";

fn io_error(e: impl std::fmt::Display) -> String {
    format!("MOD_IO: {e}")
}

fn child(root: &Path, path: &Path) -> Result<PathBuf, String> {
    if path.parent() != Some(root)
        || !path
            .file_name()
            .and_then(|v| v.to_str())
            .is_some_and(import::portable_component)
        || import::is_link(&fs::symlink_metadata(root).map_err(io_error)?)
        || import::is_link(&fs::symlink_metadata(path).map_err(io_error)?)
        || path.canonicalize().map_err(io_error)?.parent()
            != Some(root.canonicalize().map_err(io_error)?.as_path())
    {
        return Err(PROTECTED.into());
    }
    Ok(path.to_owned())
}

fn targets(kind: Kind, dir: &Path, entries: &[Entry], id: &str) -> Result<Vec<PathBuf>, String> {
    let entry = entries
        .iter()
        .find(|e| e.info.id == id)
        .ok_or("MOD_MISSING: 条目已移除")?;
    if !matches!(entry.info.source.as_str(), "local" | "paradox") {
        return Err(PROTECTED.into());
    }
    let content = entry.content.as_deref().ok_or(PROTECTED)?;
    let root = if kind == Kind::Cities {
        dir.join("Addons/Mods")
    } else {
        dir.join("mod")
    };
    let path = child(&root, content)?;
    if !path.is_dir()
        && !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"))
    {
        return Err(PROTECTED.into());
    }
    let canonical = path.canonicalize().map_err(io_error)?;
    for other in entries
        .iter()
        .filter(|e| e.info.id != id)
        .filter_map(|e| e.content.as_ref())
    {
        let other = other.canonicalize().map_err(io_error)?;
        if other.starts_with(&canonical) || canonical.starts_with(&other) {
            return Err(PROTECTED.into());
        }
    }
    let mut paths = vec![path];
    if kind != Kind::Cities {
        let file = child(&root, &dir.join(&entry.reference))?;
        if !file.is_file()
            || file
                .extension()
                .is_none_or(|s| !s.eq_ignore_ascii_case("mod"))
        {
            return Err(PROTECTED.into());
        }
        paths.push(file);
    }
    Ok(paths)
}

// 同一个回收站条目包含内容和注册文件。先保留暂存目录，失败时不得由 TempDir 自动删除用户文件。
fn recycle(
    paths: &[PathBuf],
    send: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let root = paths.first().and_then(|p| p.parent()).ok_or(PROTECTED)?;
    let stage = tempfile::Builder::new()
        .prefix("_MeetStar_")
        .tempdir_in(root)
        .map_err(io_error)?
        .keep();
    let mut moved = Vec::new();
    let result = (|| {
        for path in paths {
            child(root, path)?;
            let dest = stage.join(path.file_name().ok_or(PROTECTED)?);
            fs::rename(path, &dest).map_err(io_error)?;
            moved.push((path, dest));
        }
        send(&stage)
    })();
    if let Err(error) = result {
        for (original, staged) in moved.into_iter().rev() {
            if original.exists() {
                return Err(io_error(format!(
                    "还原目标已存在，保留 {}",
                    stage.display()
                )));
            }
            fs::rename(staged, original).map_err(io_error)?;
        }
        fs::remove_dir(stage).map_err(io_error)?;
        return Err(error);
    }
    Ok(())
}

pub(crate) struct SelectionChange {
    applied: AppliedConfig,
    written: Vec<u8>,
}

impl SelectionChange {
    /// 外部启动器已有更新时不覆盖，调用方刷新当前状态。
    pub(crate) fn rollback(self) -> Result<(), String> {
        if fs::read(&self.applied.path).map_err(io_error)? != self.written {
            return Err(STALE.into());
        }
        self.applied.restore()
    }
}

fn replace_enabled(
    lib: &Library,
    game: &str,
    docs: &Path,
    id: &str,
    known: &[String],
    replacement: Option<&Entry>,
) -> Result<Option<SelectionChange>, String> {
    let (item, kind) = super::require_game(lib, game)?;
    super::game_config::ensure_writable(lib)?;
    let dir = super::game_config::source(kind, docs);
    let current = super::active_from(lib, game, docs, None, &dir)?.ok_or(STALE)?;
    if !current.entries.iter().map(|e| &e.reference).eq(known) {
        return Err(STALE.into());
    }
    let mut changed = false;
    let mut refs = Vec::new();
    for row in current.entries {
        if row.id.as_deref() == Some(id) && !row.reference.contains("msl_locked_") {
            changed = true;
            if let Some(new) = replacement {
                refs.push(if kind == Kind::Cities {
                    new.info.id.clone()
                } else {
                    new.reference.clone()
                });
            }
        } else {
            refs.push(row.reference);
        }
    }
    if !changed {
        return Ok(None);
    }
    let applied = match kind {
        Kind::Paradox(p) => paradox::write_selection(&p.data_dir(docs), &refs, &[], Some(known))?,
        Kind::Cities => cs::write_ids(&refs, Path::new(&item.executable_path), Some(known))?,
    };
    let written = fs::read(&applied.path).map_err(io_error)?;
    Ok(Some(SelectionChange { applied, written }))
}

/// 仅移除已安装的用户目录项。回收失败时恢复当前配置，保留所有整合包引用。
pub(crate) fn delete_local(
    lib: &Library,
    game: &str,
    docs: &Path,
    id: &str,
    known: &[String],
) -> Result<(), String> {
    let (kind, dir, entries, _) = installed(lib, game, docs)?;
    if kind == Kind::Cities {
        cs::ensure_stopped()?;
    }
    let paths = targets(kind, &dir, &entries, id)?;
    let change = replace_enabled(lib, game, docs, id, known, None)?;
    if let Err(error) = recycle(&paths, |p| trash::delete(p).map_err(io_error)) {
        if let Some(change) = change {
            change.rollback()?;
        }
        return Err(error);
    }
    Ok(())
}

/// 工坊源只取自已登记的 Steam 库，拒绝使用描述文件里的任意路径。
pub(crate) fn backup(kind: Kind, docs: &Path, id: &str) -> Result<String, String> {
    let source = crate::domain::steam::libraries()
        .into_iter()
        .map(|root| {
            root.join("steamapps/workshop/content")
                .join(kind.app_id().to_string())
                .join(id)
        })
        .find(|p| p.is_dir())
        .ok_or("MOD_COPY_FAILED: 工坊内容尚未下载")?;
    let dir = match kind {
        Kind::Paradox(p) => p.data_dir(docs),
        Kind::Cities => cs::data_dir(),
    };
    import::copy_workshop(&dir, &source, id, kind == Kind::Cities)
        .map_err(|e| format!("MOD_COPY_FAILED: {e}"))
}

/// 发出退订前校验副本能被重新扫描，启用中的原项在原位置替换或移除。
pub(crate) fn prepare_unsubscribe(
    lib: &Library,
    game: &str,
    docs: &Path,
    id: &str,
    known: &[String],
    local: Option<&str>,
) -> Result<(Option<SelectionChange>, Option<String>), String> {
    let (_, _, entries, _) = installed(lib, game, docs)?;
    let replacement = local
        .map(|id| {
            entries
                .iter()
                .find(|e| e.info.id == id && e.info.is_available)
                .ok_or("MOD_COPY_FAILED: 本地副本无法读取")
        })
        .transpose()?;
    let name = entries
        .iter()
        .find(|e| e.info.id == id)
        .map(|e| e.info.name.clone());
    Ok((
        replace_enabled(lib, game, docs, id, known, replacement)?,
        name,
    ))
}

/// 只清理本启动器写入的工坊描述，官启文件与锁定快照不参与。
pub(crate) fn cleanup(kind: Kind, docs: &Path, id: &str) -> Result<(), String> {
    let Kind::Paradox(profile) = kind else {
        return Ok(());
    };
    if !manifest::numeric_id(id) {
        return Err(PROTECTED.into());
    }
    let root = profile.data_dir(docs).join("mod");
    let path = root.join(format!("msl_workshop_{id}.mod"));
    if path.try_exists().map_err(io_error)? {
        child(&root, &path)?;
        if fs::read_to_string(&path)
            .map_err(io_error)?
            .starts_with(paradox::GENERATED_MARKER)
        {
            trash::delete(&path).map_err(io_error)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::adapters::HOI4;
    use super::*;

    #[test]
    fn workshop_copy_is_independent_and_local_recycle_can_rollback() {
        let temp = tempfile::tempdir().unwrap();
        let game = temp.path().join("game");
        let source = temp.path().join("123");
        fs::create_dir_all(source.join("common")).unwrap();
        fs::write(source.join("common/example.txt"), b"data").unwrap();
        fs::write(
            source.join("descriptor.mod"),
            r#"name="Example" remote_file_id="123" path="D:/author" dependencies={"Base"}"#,
        )
        .unwrap();
        let id = import::copy_workshop(&game, &source, "123", false).unwrap();
        let (entries, _) = paradox::scan(HOI4, &game).unwrap();
        let paths = targets(Kind::Paradox(HOI4), &game, &entries, &id).unwrap();
        assert_eq!(paths.len(), 2);
        let text = fs::read_to_string(paths[0].join("descriptor.mod")).unwrap();
        assert!(!text.contains("remote_file_id") && !text.contains("D:/author"));
        assert!(text.contains("Base"));
        assert!(recycle(&paths, |_| Err("cancelled".into())).is_err());
        assert!(paths.iter().all(|p| p.exists()));
        let bin = temp.path().join("bin");
        recycle(&paths, |stage| fs::rename(stage, &bin).map_err(io_error)).unwrap();
        assert!(paths.iter().all(|p| !p.exists()));
        assert_eq!(
            fs::read(bin.join("msl_local_steam_123/common/example.txt")).unwrap(),
            b"data"
        );
        assert!(source.join("common/example.txt").is_file());
    }

    #[test]
    fn local_copy_replaces_enabled_position_and_rollback_respects_external_edits() {
        let temp = tempfile::tempdir().unwrap();
        let docs = temp.path();
        let game = HOI4.data_dir(docs);
        let source = docs.join("123");
        fs::create_dir_all(&source).unwrap();
        fs::write(
            source.join("descriptor.mod"),
            r#"name="Example" remote_file_id="123""#,
        )
        .unwrap();
        let local = import::copy_workshop(&game, &source, "123", false).unwrap();
        fs::write(
            game.join("mod/ugc_123.mod"),
            r#"name="Example" remote_file_id="123" path="mod/example""#,
        )
        .unwrap();
        let config = game.join("dlc_load.json");
        let original = r#"{"enabled_mods":["mod/first.mod","mod/ugc_123.mod","mod/last.mod"],"disabled_dlcs":["keep"]}"#;
        fs::write(&config, original).unwrap();
        let lib = Library {
            items: vec![crate::domain::library::GameItem {
                name: "test".into(),
                executable_path: "hoi4.exe".into(),
                arguments: None,
                working_directory: None,
                icon_path: None,
                instance: Default::default(),
                game_overrides: Default::default(),
                initial: "T".into(),
                version: None,
                last_launch: None,
                cover: None,
            }],
            appearance: Default::default(),
        };
        let known = vec![
            "mod/first.mod".into(),
            "mod/ugc_123.mod".into(),
            "mod/last.mod".into(),
        ];
        let prepare = |copy| {
            prepare_unsubscribe(&lib, "test", docs, "steam:123", &known, copy)
                .unwrap()
                .0
                .unwrap()
        };
        assert!(prepare_unsubscribe(&lib, "test", docs, "steam:123", &[], None).is_err());
        let replaced = prepare(Some(&local));
        let read =
            || serde_json::from_slice::<serde_json::Value>(&fs::read(&config).unwrap()).unwrap();
        assert_eq!(
            read()["enabled_mods"],
            serde_json::json!([
                "mod/first.mod",
                "mod/msl_local_steam_123.mod",
                "mod/last.mod"
            ])
        );
        replaced.rollback().unwrap();
        assert_eq!(fs::read_to_string(&config).unwrap(), original);
        let removed = prepare(None);
        assert_eq!(
            read()["enabled_mods"],
            serde_json::json!(["mod/first.mod", "mod/last.mod"])
        );
        fs::write(&config, "{}").unwrap();
        assert!(removed.rollback().is_err());
        assert_eq!(fs::read_to_string(&config).unwrap(), "{}");
    }

    #[test]
    fn rejects_external_shared_and_workshop_paths() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("mod");
        fs::create_dir_all(root.join("same")).unwrap();
        fs::create_dir_all(temp.path().join("outside")).unwrap();
        for (name, location) in [("a", "mod/same"), ("b", "mod/same"), ("c", "outside")] {
            fs::write(
                root.join(format!("{name}.mod")),
                format!("name=\"{name}\" path=\"{location}\""),
            )
            .unwrap();
        }
        let (entries, _) = paradox::scan(HOI4, temp.path()).unwrap();
        for id in [
            "local:a.mod",
            "local:c.mod",
            "steam:123",
            "builtin:UnlimitedMoney",
        ] {
            assert!(targets(Kind::Paradox(HOI4), temp.path(), &entries, id).is_err());
        }
        assert!(import::copy_workshop(temp.path(), &root, "../mod", false).is_err());
    }
}
