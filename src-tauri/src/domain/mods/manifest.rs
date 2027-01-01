//! MeetStar 社区整合包 v1/v2 交换清单。不读写模组内容或机器专属路径。

use std::fs;
use std::io::Read;
use std::path::Path;

use serde::{Deserialize, Serialize};

use super::{atomic_write, valid_pack, Modpack};

const MAX_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    format: String,
    format_version: u32,
    game_id: String,
    name: String,
    mods: Vec<Reference>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    lock_algorithm: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Reference {
    source: String,
    id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    sha256: Option<String>,
}

pub(crate) fn numeric_id(id: &str) -> bool {
    id.len() <= 20
        && id.parse::<u64>().is_ok_and(|id| id > 0)
        && id.bytes().all(|byte| byte.is_ascii_digit())
        && !id.starts_with('0')
}

pub(super) fn valid_reference(game_id: &str, source: &str, id: &str) -> bool {
    match source {
        "steam" => numeric_id(id),
        "paradox" if game_id != "cities_skylines" => numeric_id(id),
        // HOI4 本地引用指向注册描述文件；C:S 本地引用指向用户模组目录。
        "local" if super::PROFILES.iter().any(|p| p.game_id == game_id) => {
            super::import::portable_component(id) && id.to_ascii_lowercase().ends_with(".mod")
        }
        "local" | "builtin" if game_id == "cities_skylines" => {
            super::import::portable_component(id) && !id.starts_with('_')
        }
        _ => false,
    }
}

fn check_path(path: &Path) -> Result<(), String> {
    if !path.is_absolute()
        || !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("mslmodpack"))
    {
        return Err("MOD_INVALID: 整合包文件路径无效".into());
    }
    Ok(())
}

pub(super) fn read_versioned(
    path: &Path,
    game_id: &str,
) -> Result<(Modpack, Option<super::revisions::Locks>), String> {
    parse(&read_bytes(path)?, game_id)
}

pub(super) fn read_bytes(path: &Path) -> Result<Vec<u8>, String> {
    check_path(path)?;
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take(MAX_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|e| format!("MOD_IO: {e}"))?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("MOD_INVALID: 整合包文件过大".into());
    }
    Ok(bytes)
}

pub(super) fn parse(
    bytes: &[u8],
    game_id: &str,
) -> Result<(Modpack, Option<super::revisions::Locks>), String> {
    let mut manifest: Manifest =
        serde_json::from_slice(bytes).map_err(|e| format!("MOD_INVALID: {e}"))?;
    if manifest.format != "meetstar.modpack"
        || !matches!(manifest.format_version, 1 | 2)
        || manifest.game_id != game_id
        || manifest
            .mods
            .iter()
            .any(|entry| !valid_reference(game_id, &entry.source, &entry.id))
    {
        return Err("MOD_INVALID: 整合包格式、游戏或来源无效".into());
    }
    // 旧版分享清单可能含内置选项，导入时不改变玩家自己的设置。
    if game_id == "cities_skylines" {
        manifest.mods.retain(|entry| entry.source != "builtin");
    }
    let locks = if manifest.format_version == 2 {
        if manifest.lock_algorithm.as_deref() != Some("meetstar-content-sha256-v1")
            || manifest
                .mods
                .iter()
                .any(|entry| !entry.sha256.as_deref().is_some_and(super::content::is_hash))
        {
            return Err("MOD_INVALID: 锁定清单哈希无效".into());
        }
        Some(
            manifest
                .mods
                .iter()
                .map(|entry| {
                    (
                        format!("{}:{}", entry.source, entry.id),
                        entry.sha256.clone().unwrap(),
                    )
                })
                .collect(),
        )
    } else {
        if manifest.lock_algorithm.is_some()
            || manifest.mods.iter().any(|entry| entry.sha256.is_some())
        {
            return Err("MOD_INVALID: v1 清单包含锁定字段".into());
        }
        None
    };
    let pack = Modpack {
        name: manifest.name,
        mod_ids: manifest
            .mods
            .into_iter()
            .map(|entry| format!("{}:{}", entry.source, entry.id))
            .collect(),
    };
    if !valid_pack(&pack) || pack.name.trim() != pack.name {
        return Err("MOD_INVALID: 整合包名称或条目无效".into());
    }
    Ok((pack, locks))
}

pub(super) fn write_versioned(
    path: &Path,
    pack: &Modpack,
    game_id: &str,
    locks: Option<&super::revisions::Locks>,
) -> Result<(), String> {
    check_path(path)?;
    if !valid_pack(pack) {
        return Err("MOD_INVALID: 整合包无效".into());
    }
    let mods = pack
        .mod_ids
        .iter()
        .map(|reference| {
            let (source, id) = reference
                .split_once(':')
                .filter(|(source, id)| valid_reference(game_id, source, id))
                .ok_or("MOD_INVALID: 整合包包含不支持的模组 ID")?;
            Ok(Reference {
                source: source.into(),
                id: id.into(),
                sha256: locks.and_then(|locks| locks.get(reference)).cloned(),
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    let manifest = Manifest {
        format: "meetstar.modpack".into(),
        format_version: if locks.is_some() { 2 } else { 1 },
        game_id: game_id.into(),
        name: pack.name.clone(),
        mods,
        lock_algorithm: locks.map(|_| "meetstar-content-sha256-v1".into()),
    };
    let bytes = serde_json::to_vec_pretty(&manifest).map_err(|e| format!("MOD_IO: {e}"))?;
    atomic_write(path, &bytes).map_err(|e| format!("MOD_IO: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cities_references_are_scoped_to_the_game() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("cities.mslmodpack");
        let pack = Modpack {
            name: "City".into(),
            mod_ids: vec!["local:Traffic".into(), "steam:456".into()],
        };
        write_versioned(&path, &pack, "cities_skylines", None).unwrap();
        assert_eq!(read_versioned(&path, "cities_skylines").unwrap().0, pack);
        assert!(write_versioned(&path, &pack, "hoi4", None).is_err());
        assert!(!valid_reference("cities_skylines", "builtin", "../escape"));
    }

    #[test]
    fn round_trip_preserves_order_and_rejects_invalid_reference() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pack.mslmodpack");
        let mut pack = Modpack {
            name: "Example".into(),
            mod_ids: vec![
                "paradox:123".into(),
                "steam:456".into(),
                "local:test.mod".into(),
            ],
        };
        write_versioned(&path, &pack, "hoi4", None).unwrap();
        assert_eq!(
            read_versioned(&path, "hoi4").unwrap().0.mod_ids,
            pack.mod_ids
        );
        pack.mod_ids.push("local:../bad.mod".into());
        assert!(write_versioned(&path, &pack, "hoi4", None).is_err());
        let bytes = fs::read_to_string(&path)
            .unwrap()
            .replace("\"formatVersion\": 1", "\"formatVersion\": 2");
        fs::write(&path, bytes).unwrap();
        assert!(read_versioned(&path, "hoi4").is_err());
    }

    #[test]
    fn locked_manifest_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("locked.mslmodpack");
        let pack = Modpack {
            name: "Locked".into(),
            mod_ids: vec!["steam:12".into()],
        };
        let locks = std::collections::BTreeMap::from([("steam:12".into(), "a".repeat(64))]);
        write_versioned(&path, &pack, "hoi4", Some(&locks)).unwrap();
        let (loaded, loaded_locks) = read_versioned(&path, "hoi4").unwrap();
        assert_eq!(loaded, pack);
        assert_eq!(loaded_locks, Some(locks));
    }
}
