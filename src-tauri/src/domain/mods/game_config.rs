//! MSL 配置来源随游戏库锁切换。只复制游戏配置，模组与存档仍由原目录管理。
//! 独立启动尚未通过实机验证，副本只读，禁止临时替换官方文件。

use super::{cgsf, cs, game_kind, Kind};
use crate::bus::event::{Event, APPEARANCE_CHANGED};
use crate::domain::{config, launcher, library::Library};
use crate::models::AppearanceSettings;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

const INVALID: &str = "GAME_SETTINGS_INVALID:";
fn io(error: impl std::fmt::Display) -> String {
    format!("GAME_SETTINGS_IO: {error}")
}

/// 所有启动和配置写入口共用守卫。未验证独立启动时由界面提示切回共用。
pub(crate) fn ensure_writable(lib: &Library) -> Result<(), String> {
    if lib.appearance.independent_game_config {
        return Err("GAME_CONFIG_UNVERIFIED:".into());
    }
    Ok(())
}

/// 官方目录仅由内置适配器和系统文档目录确定。
pub(crate) fn source(kind: Kind, documents: &Path) -> PathBuf {
    match kind {
        Kind::Paradox(p) => p.data_dir(documents),
        Kind::Cities => cs::data_dir(),
    }
}

fn files(kind: Kind) -> &'static [&'static str] {
    match kind {
        Kind::Paradox(_) => &["pdx_settings.txt", "dlc_load.json"],
        Kind::Cities => &["userGameState.cgs"],
    }
}

fn snapshot(kind: Kind, dir: &Path, target: Option<&Path>) -> Result<String, String> {
    let mut hash = Sha256::new();
    for name in files(kind) {
        let path = dir.join(name);
        let meta = match fs::symlink_metadata(&path) {
            Ok(meta) => meta,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(io(e)),
        };
        let limit = match *name {
            "pdx_settings.txt" => 256 * 1024,
            "dlc_load.json" => 2 * 1024 * 1024,
            _ => 16 * 1024 * 1024,
        };
        if !meta.is_file() || meta.len() > limit {
            return Err(INVALID.into());
        }
        let bytes = fs::read(path).map_err(io)?;
        match *name {
            "dlc_load.json" => {
                #[derive(serde::Deserialize)]
                struct Load {
                    enabled_mods: Vec<String>,
                    #[serde(default, rename = "disabled_dlcs")]
                    _disabled_dlcs: Vec<String>,
                }
                let load: Load =
                    serde_json::from_slice(bytes.strip_prefix(&[239, 187, 191]).unwrap_or(&bytes))
                        .map_err(|_| INVALID)?;
                if load.enabled_mods.len() > 2000 {
                    return Err(INVALID.into());
                }
            }
            "userGameState.cgs" => {
                cgsf::parse(&bytes).map_err(|_| INVALID)?;
            }
            _ => {
                std::str::from_utf8(&bytes).map_err(|_| INVALID)?;
            }
        }
        hash.update(name);
        hash.update((bytes.len() as u64).to_le_bytes());
        hash.update(&bytes);
        if let Some(target) = target {
            fs::write(target.join(name), bytes).map_err(io)?;
        }
    }
    Ok(format!("{:x}", hash.finalize()))
}

fn validate(kind: Kind, dir: &Path, expected: &str) -> Result<(), String> {
    if !dir.is_dir() || snapshot(kind, dir, None)? != expected {
        return Err(INVALID.into());
    }
    Ok(())
}

fn initialize(
    next: &mut AppearanceSettings,
    kinds: &[Kind],
    documents: &Path,
    root: &Path,
    save: impl FnOnce(&AppearanceSettings) -> Result<(), String>,
) -> Result<(), String> {
    let mut pending = Vec::new();
    for &kind in kinds {
        let id = kind.storage_id();
        let dir = root.join(id);
        if let Some(expected) = next.game_config_copies.get(id) {
            validate(kind, &dir, expected)?;
            continue;
        }
        if dir.try_exists().map_err(io)? {
            return Err(INVALID.into());
        }
        fs::create_dir_all(root).map_err(io)?;
        let stage = tempfile::tempdir_in(root).map_err(io)?;
        let digest = snapshot(kind, &source(kind, documents), Some(stage.path()))?;
        next.game_config_copies.insert(id.into(), digest);
        pending.push((kind, stage, dir));
    }
    for (kind, _, _) in &pending {
        if snapshot(*kind, &source(*kind, documents), None)?
            != next.game_config_copies[kind.storage_id()]
        {
            return Err("GAME_SETTINGS_CHANGED:".into());
        }
    }
    let mut published = Vec::new();
    let result = (|| {
        for (_, stage, dir) in &pending {
            fs::rename(stage.path(), dir).map_err(io)?;
            published.push((dir, stage));
        }
        save(next).map_err(io)
    })();
    if result.is_err() {
        for (dir, stage) in published {
            if let Err(e) = fs::rename(dir, stage.path()) {
                crate::logging::warn("game_config", &io(e));
            }
        }
    }
    result
}

fn commit(lib: &mut Library, next: AppearanceSettings) {
    lib.appearance = next;
    crate::bus::publish(Event::host(APPEARANCE_CHANGED, &lib.appearance));
}

/// 在库锁内一次发布所有副本。运行中、旧覆盖冲突或写入失败时保留原模式。
pub(crate) fn switch(lib: &mut Library, documents: &Path, shared: bool) -> Result<(), String> {
    let independent = !shared;
    if lib.appearance.independent_game_config == independent {
        return Ok(());
    }
    let mut kinds = Vec::new();
    for item in &lib.items {
        launcher::ensure_stopped(Path::new(&item.executable_path))?;
        if !shared && !item.game_overrides.is_empty() {
            return Err("GAME_SETTINGS_ARGUMENT:".into());
        }
        if let Some(kind) = game_kind(&item.executable_path) {
            if !kinds.contains(&kind) {
                kinds.push(kind);
            }
        }
    }
    let mut next = lib.appearance.clone();
    next.independent_game_config = independent;
    if shared {
        config::save_appearance(&next).map_err(io)?;
    } else {
        initialize(
            &mut next,
            &kinds,
            documents,
            &config::default_directory().join("game-config"),
            config::save_appearance,
        )?;
    }
    commit(lib, next);
    Ok(())
}

/// 返回当前配置目录。独立模式下新游戏首次读取时初始化，已登记副本损坏时报错。
pub(crate) fn directory(
    lib: &mut Library,
    kind: Kind,
    documents: &Path,
) -> Result<PathBuf, String> {
    if !lib.appearance.independent_game_config {
        return Ok(source(kind, documents));
    }
    let root = config::default_directory().join("game-config");
    let dir = root.join(kind.storage_id());
    if let Some(expected) = lib.appearance.game_config_copies.get(kind.storage_id()) {
        validate(kind, &dir, expected)?;
    } else {
        let mut next = lib.appearance.clone();
        initialize(
            &mut next,
            &[kind],
            documents,
            &root,
            config::save_appearance,
        )?;
        commit(lib, next);
    }
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::mods::adapters::{EU4, HOI4};

    #[test]
    fn copies_preserve_order_and_never_resync_or_recreate() {
        let temp = tempfile::tempdir().unwrap();
        let docs = temp.path();
        let root = docs.join("copies");
        let dir = HOI4.data_dir(docs);
        fs::create_dir_all(&dir).unwrap();
        let original = br#"{"enabled_mods":["b","a","b"],"disabled_dlcs":["dlc"],"extra":1}"#;
        fs::write(dir.join("dlc_load.json"), original).unwrap();
        fs::write(dir.join("pdx_settings.txt"), "a=1").unwrap();
        let mut settings: AppearanceSettings = serde_json::from_str("{}").unwrap();
        assert!(!settings.independent_game_config);
        let kinds = [Kind::Paradox(HOI4), Kind::Paradox(EU4)];
        initialize(&mut settings, &kinds, docs, &root, |_| Ok(())).unwrap();
        fs::write(dir.join("dlc_load.json"), "{}").unwrap();
        initialize(&mut settings, &kinds, docs, &root, |_| Ok(())).unwrap();
        assert_eq!(fs::read(root.join("hoi4/dlc_load.json")).unwrap(), original);
        let path = root.join("hoi4/pdx_settings.txt");
        assert_eq!(fs::read_to_string(&path).unwrap(), "a=1");
        fs::remove_file(path).unwrap();
        assert!(initialize(&mut settings, &kinds, docs, &root, |_| Ok(())).is_err());
        assert_eq!(fs::read(dir.join("dlc_load.json")).unwrap(), b"{}");
    }

    #[test]
    fn failed_switch_discards_staged_copies() {
        let temp = tempfile::tempdir().unwrap();
        let docs = temp.path();
        let root = docs.join("copies");
        let kinds = [Kind::Paradox(HOI4), Kind::Paradox(EU4)];
        assert!(initialize(
            &mut AppearanceSettings::default(),
            &kinds,
            docs,
            &root,
            |_| Err("disk".into())
        )
        .is_err());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        fs::create_dir_all(EU4.data_dir(docs)).unwrap();
        fs::write(EU4.data_dir(docs).join("dlc_load.json"), "{").unwrap();
        assert!(initialize(
            &mut AppearanceSettings::default(),
            &kinds,
            docs,
            &root,
            |_| panic!()
        )
        .is_err());
        assert_eq!(fs::read_dir(root).unwrap().count(), 0);
    }

    #[test]
    fn unverified_mode_blocks_writes_before_resolving_game() {
        let mut lib = Library {
            items: vec![],
            appearance: AppearanceSettings {
                independent_game_config: true,
                ..Default::default()
            },
        };
        let docs = Path::new(".");
        let expected = "GAME_CONFIG_UNVERIFIED:";
        assert_eq!(
            super::super::apply(&lib, "test", docs, "").unwrap_err(),
            expected
        );
        assert_eq!(
            super::super::toggle(&lib, "test", docs, &[], None, None).unwrap_err(),
            expected
        );
        assert_eq!(
            super::super::reorder(&lib, "test", docs, &[], &[]).unwrap_err(),
            expected
        );
        assert_eq!(
            super::super::launch(&mut lib, "test", "", docs, false, None)
                .err()
                .unwrap(),
            expected
        );
    }
}
