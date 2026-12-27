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
        persist_records(kind, &records)?;
    }
    Ok(pack)
}

#[cfg(test)]
mod tests {
    use super::*;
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
            kind: Kind::Hoi4,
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
