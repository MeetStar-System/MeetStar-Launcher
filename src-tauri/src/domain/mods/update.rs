//! 整合包更新。路径仅来自原生对话框，前端凭一次性标识提交最近的预览。
//! 预检期间释放库锁，确认时重新校验文件字节与目标修订。

use super::{
    manifest, packs_path, persist_records, preflight, read_record, require_game, revisions, Kind,
    Library, Modpack,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};

const STALE: &str = "MOD_INVALID: 清单或整合包已变化，请重新比较";
static NEXT: AtomicU64 = AtomicU64::new(1);
static PENDING: Mutex<Option<Pending>> = Mutex::new(None);

struct Pending {
    token: String,
    game: String,
    kind: Kind,
    path: PathBuf,
    digest: [u8; 32],
    id: String,
    number: u64,
}

#[derive(Serialize)]
pub(crate) struct Preview {
    token: String,
    current: revisions::Revision,
    candidate: Modpack,
    locks: Option<revisions::Locks>,
    items: Vec<preflight::Item>,
}

/// 读取目标并检查候选内容，预检期间目标变化则丢弃结果。
pub(crate) fn preview(
    game: &str,
    kind: Kind,
    documents: &Path,
    pack: &Modpack,
    path: &Path,
) -> Result<Preview, String> {
    let record = read_record(kind, &pack.name)?;
    if &record.pack != pack {
        return Err(STALE.into());
    }
    let bytes = manifest::read_bytes(path)?;
    let (candidate, locks) = manifest::parse(&bytes, kind.storage_id())?;
    let items = preflight::inspect_pack(game, documents, kind, &candidate, locks.as_ref())?;
    let latest = read_record(kind, &pack.name)?;
    let current = record.current().clone();
    if latest.id != record.id || latest.current().number != current.number {
        return Err(STALE.into());
    }
    let token = NEXT.fetch_add(1, Ordering::Relaxed).to_string();
    let pending = Pending {
        token: token.clone(),
        game: game.into(),
        kind,
        path: path.into(),
        digest: Sha256::digest(&bytes).into(),
        id: record.id,
        number: current.number,
    };
    *PENDING.lock().map_err(|_| STALE)? = Some(pending);
    Ok(Preview {
        token,
        current,
        candidate,
        locks,
        items,
    })
}

/// 同名时只预览，选择文件后发生名称变化则拒绝套用到其他包。
pub(crate) fn collision(
    game: &str,
    kind: Kind,
    documents: &Path,
    path: &Path,
) -> Result<Option<Preview>, String> {
    let (candidate, _) = manifest::read_versioned(path, kind.storage_id())?;
    let existing = super::load_records(&packs_path(kind))?
        .into_iter()
        .find(|r| r.pack.name.eq_ignore_ascii_case(&candidate.name));
    let Some(record) = existing else {
        return Ok(None);
    };
    let report = preview(game, kind, documents, &record.pack, path)?;
    if !report
        .candidate
        .name
        .eq_ignore_ascii_case(&record.pack.name)
    {
        return Err(STALE.into());
    }
    Ok(Some(report))
}

fn rollback_target(
    record: &revisions::Record,
    number: u64,
) -> Result<(&revisions::Revision, String), String> {
    let target = record
        .history
        .iter()
        .find(|r| r.number == number && r.number != record.current().number)
        .ok_or(STALE)?;
    let bytes = serde_json::to_vec(&(&record.id, record.current(), target))
        .map_err(|e| format!("MOD_IO: {e}"))?;
    Ok((target, format!("{:x}", Sha256::digest(bytes))))
}

/// 预检历史清单；预检期间记录或任一修订变化时要求刷新。
pub(crate) fn preview_rollback(
    game: &str,
    kind: Kind,
    documents: &Path,
    name: &str,
    number: u64,
) -> Result<Preview, String> {
    let record = read_record(kind, name)?;
    let (target, token) = rollback_target(&record, number)?;
    let items =
        preflight::inspect_pack(game, documents, kind, &target.pack, target.locks.as_ref())?;
    verify_rollback(&read_record(kind, name)?, number, &token)?;
    Ok(Preview {
        token,
        current: record.current().clone(),
        candidate: target.pack.clone(),
        locks: target.locks.clone(),
        items,
    })
}

pub(super) fn verify_rollback(
    record: &revisions::Record,
    number: u64,
    token: &str,
) -> Result<revisions::Revision, String> {
    let (target, expected) = rollback_target(record, number)?;
    if token != expected {
        return Err(STALE.into());
    }
    Ok(target.clone())
}

impl Pending {
    fn candidate(&self) -> Result<(Modpack, Option<revisions::Locks>), String> {
        let bytes = manifest::read_bytes(&self.path)?;
        if <[u8; 32]>::from(Sha256::digest(&bytes)) != self.digest {
            return Err(STALE.into());
        }
        manifest::parse(&bytes, self.kind.storage_id())
    }

    fn append(
        &self,
        records: &mut [revisions::Record],
        unlock: bool,
    ) -> Result<(Modpack, bool), String> {
        let record = records
            .iter_mut()
            .find(|r| r.id == self.id && r.current().number == self.number)
            .ok_or(STALE)?;
        let (mut pack, locks) = self.candidate()?;
        pack.name = record.pack.name.clone();
        if record.current().locks.is_some() && locks.is_none() && !unlock {
            return Err("MOD_INVALID: 需要确认解除内容锁定".into());
        }
        let changed = record.pack != pack || record.current().locks != locks;
        if changed {
            record.append(pack.clone(), locks);
        }
        Ok((pack, changed))
    }
}

/// 由调用方持有游戏库锁，校验或持久化失败时保留原修订。
pub(crate) fn apply(
    lib: &Library,
    game: &str,
    token: &str,
    unlock: bool,
    copy_name: Option<String>,
    documents: &Path,
) -> Result<Modpack, String> {
    let (_, kind) = require_game(lib, game)?;
    let pending = PENDING
        .lock()
        .map_err(|_| STALE)?
        .take_if(|p| p.game == game && p.kind == kind && p.token == token)
        .ok_or(STALE)?;
    let mut records = super::load_records(&packs_path(kind))?;
    if let Some(name) = copy_name {
        if !records
            .iter()
            .any(|r| r.id == pending.id && r.current().number == pending.number)
        {
            return Err(STALE.into());
        }
        let (mut pack, locks) = pending.candidate()?;
        pack.name = name.trim().to_owned();
        return super::insert_pack(kind, pack, locks);
    }
    let (pack, changed) = pending.append(&mut records, unlock)?;
    if changed {
        let record = records
            .iter_mut()
            .find(|record| record.id == pending.id)
            .ok_or(STALE)?;
        let previous = record.history.len() - 2;
        let old = &record.history[previous];
        if old.locks.is_none() && !old.pack.mod_ids.is_empty() {
            match super::lock_content(lib, game, documents, &old.pack) {
                Ok(locks) => record.history[previous].locks = Some(locks),
                Err(reason) if reason.starts_with("MOD_MISSING:") => {
                    crate::logging::warn("mods", "旧清单缺少模组，仅保留清单")
                }
                Err(reason) => return Err(reason),
            }
        }
        persist_records(kind, &records)?;
    }
    Ok(pack)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[cfg(windows)]
    fn isolated_pack_lifecycle() {
        use super::super::{config, export_pack, import_pack, rollback, tasks};
        // 子进程单独设置配置根，其他并行单测和用户配置不受影响。
        let Ok(phase) = std::env::var("MSL_TEST_PACK_PHASE") else {
            let dir = tempfile::tempdir().unwrap();
            for phase in ["write", "restart"] {
                let status = std::process::Command::new(std::env::current_exe().unwrap())
                    .args([
                        "--exact",
                        "domain::mods::update::tests::isolated_pack_lifecycle",
                    ])
                    .env("LOCALAPPDATA", dir.path())
                    .env("MSL_TEST_PACK_PHASE", phase)
                    .current_dir(dir.path())
                    .status()
                    .unwrap();
                assert!(status.success());
            }
            assert!(dir
                .path()
                .join("MeetStar-Launcher/modpacks/hoi4.json")
                .is_file());
            return;
        };
        let root = std::env::current_dir().unwrap();
        assert_eq!(config::default_directory(), root.join("MeetStar-Launcher"));
        let game = "test";
        let kind = Kind::Paradox(super::super::adapters::HOI4);
        if phase == "restart" {
            assert_eq!(tasks::tracked(game).unwrap().len(), 2);
            let stored = read_record(kind, "copy").unwrap();
            assert_eq!(stored.current().number, 3);
            assert!(stored.current().locks.is_some());
            return;
        }
        assert!(!config::default_directory().exists());
        config::save_apps(&[crate::models::LauncherApp {
            name: game.into(),
            executable_path: "hoi4.exe".into(),
            ..Default::default()
        }])
        .unwrap();
        let lib = crate::domain::library::init_library().into_inner().unwrap();
        let path = root.join("pack.mslmodpack");
        let pack = Modpack {
            name: "original".into(),
            mod_ids: vec!["steam:42".into()],
        };
        let locks = revisions::Locks::from([("steam:42".into(), "a".repeat(64))]);
        manifest::write_versioned(&path, &pack, "hoi4", Some(&locks)).unwrap();
        import_pack(&lib, game, &path).unwrap();
        let eu4 = Kind::Paradox(super::super::adapters::EU4);
        assert!(manifest::read_versioned(&path, eu4.storage_id()).is_err());
        let other = Modpack {
            name: pack.name.clone(),
            mod_ids: vec!["local:test.mod".into()],
        };
        super::super::insert_pack(eu4, other.clone(), None).unwrap();
        assert_eq!(read_record(eu4, &pack.name).unwrap().pack, other);
        assert_eq!(read_record(kind, &pack.name).unwrap().pack, pack);
        let preview = collision(game, kind, &root, &path).unwrap().unwrap();
        let copy = apply(
            &lib,
            game,
            &preview.token,
            false,
            Some("copy".into()),
            &root,
        )
        .unwrap();
        let first = read_record(kind, "copy").unwrap();
        assert_eq!(first.history.len(), 1);
        assert_eq!(first.current().locks.as_ref(), Some(&locks));
        export_pack(&lib, game, "copy", &path, false, Some(first.current())).unwrap();
        assert_eq!(
            manifest::read_versioned(&path, "hoi4").unwrap(),
            (copy.clone(), Some(locks))
        );
        let changed = Modpack {
            name: "copy".into(),
            mod_ids: vec!["steam:43".into()],
        };
        super::super::save(&lib, game, changed, Some("copy")).unwrap();
        assert!(export_pack(&lib, game, "copy", &path, false, Some(first.current())).is_err());
        let restore = preview_rollback(game, kind, &root, "copy", 1).unwrap();
        rollback(&lib, game, "copy", 1, &restore.token).unwrap();
        assert!(rollback(&lib, game, "copy", 1, &restore.token).is_err());
        assert_eq!(read_record(kind, "original").unwrap().pack, pack);
        assert_eq!(
            tasks::track_batch(game, &["steam:42", "paradox:42"]).unwrap(),
            2
        );
        assert_eq!(tasks::track_batch(game, &["steam:42"]).unwrap(), 0);
    }

    #[test]
    fn rollback_binds_both_revisions_and_record() {
        let pack = Modpack {
            name: "a".into(),
            mod_ids: vec!["steam:1".into()],
        };
        let mut record = revisions::Record::new(pack.clone());
        record.append(
            Modpack {
                name: "b".into(),
                mod_ids: vec![],
            },
            None,
        );
        let (_, token) = rollback_target(&record, 1).unwrap();
        assert_eq!(verify_rollback(&record, 1, &token).unwrap().pack, pack);
        assert!(rollback_target(&record, 2).is_err());
        let mut other = record.clone();
        other.id.push('x');
        assert!(verify_rollback(&other, 1, &token).is_err());
        other = record.clone();
        other.history[0].pack.mod_ids.clear();
        assert!(verify_rollback(&other, 1, &token).is_err());
        record.append(pack, None);
        assert!(verify_rollback(&record, 1, &token).is_err());
    }

    #[test]
    fn update_rechecks_file_revision_and_unlock_before_append() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("update.mslmodpack");
        let bytes = br#"{"format":"meetstar.modpack","formatVersion":1,"gameId":"hoi4","name":"other","mods":[{"source":"steam","id":"42"}]}"#;
        std::fs::write(&path, bytes).unwrap();
        let pack = Modpack {
            name: "local".into(),
            mod_ids: vec!["steam:42".into()],
        };
        let mut record = revisions::Record::new(pack.clone());
        record.append(
            pack.clone(),
            Some(revisions::Locks::from([(
                "steam:42".into(),
                "a".repeat(64),
            )])),
        );
        let mut pending = Pending {
            token: "1".into(),
            game: "test".into(),
            kind: Kind::Paradox(super::super::adapters::HOI4),
            path: path.clone(),
            digest: Sha256::digest(bytes).into(),
            id: record.id.clone(),
            number: record.current().number,
        };
        let mut records = [record];
        assert!(pending.append(&mut records, false).is_err());
        std::fs::write(&path, b"{}").unwrap();
        assert!(pending.append(&mut records, true).is_err());
        std::fs::write(&path, bytes).unwrap();
        assert_eq!(
            pending.append(&mut records, true).unwrap(),
            (pack.clone(), true)
        );
        assert!(pending.append(&mut records, true).is_err());
        pending.number += 1;
        assert_eq!(pending.append(&mut records, false).unwrap(), (pack, false));
        assert_eq!(records[0].history.len(), 3);
        assert!(records[0].history[1].locks.is_some());

        let candidate = Modpack {
            name: "upstream".into(),
            mod_ids: vec!["local:demo.mod".into(), "steam:42".into()],
        };
        let mut locks = revisions::Locks::from([
            ("steam:42".into(), "b".repeat(64)),
            ("local:demo.mod".into(), "c".repeat(64)),
        ]);
        for hash in ["b", "d"] {
            locks.insert("steam:42".into(), hash.repeat(64));
            manifest::write_versioned(&path, &candidate, "hoi4", Some(&locks)).unwrap();
            pending.digest = Sha256::digest(manifest::read_bytes(&path).unwrap()).into();
            let (saved, changed) = pending.append(&mut records, false).unwrap();
            assert!(changed);
            assert_eq!(saved.name, "local");
            assert_eq!(saved.mod_ids, candidate.mod_ids);
            assert_eq!(records[0].current().locks.as_ref(), Some(&locks));
            pending.number += 1;
        }
        assert_eq!(records[0].history.len(), 5);
        assert!(records[0].valid());
    }
}
