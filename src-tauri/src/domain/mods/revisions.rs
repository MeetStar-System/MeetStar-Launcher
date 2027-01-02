//! 整合包修订与内容快照。修订追加写入整合包原子存储，快照按内容哈希寻址。

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::{content, descriptor, paradox, Entry, Modpack};

pub(super) type Locks = BTreeMap<String, String>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Revision {
    pub number: u64,
    pub timestamp: i64,
    pub pack: Modpack,
    pub locks: Option<Locks>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Record {
    #[serde(flatten)]
    pub pack: Modpack,
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub history: Vec<Revision>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<super::collections::Origin>,
}

impl Record {
    pub fn migrate(&mut self) {
        if self.id.is_empty() {
            self.id = format!("{:x}", Sha256::digest(self.pack.name.as_bytes()));
        }
        if self.history.is_empty() {
            self.history.push(Revision {
                number: 1,
                timestamp: 0,
                pack: self.pack.clone(),
                locks: None,
            });
        }
    }

    pub fn new(pack: Modpack) -> Self {
        let mut record = Self {
            pack: pack.clone(),
            id: format!(
                "{:x}",
                Sha256::digest(format!(
                    "{}:{}",
                    pack.name,
                    chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
                ))
            ),
            history: vec![],
            origin: None,
        };
        record.append(pack, None);
        record
    }

    pub fn current(&self) -> &Revision {
        self.history.last().expect("validated revision history")
    }

    pub fn append(&mut self, pack: Modpack, locks: Option<Locks>) {
        let number = self
            .history
            .last()
            .map_or(1, |revision| revision.number + 1);
        self.pack = pack.clone();
        self.history.push(Revision {
            number,
            timestamp: chrono::Utc::now().timestamp_millis(),
            pack,
            locks,
        });
    }

    pub fn valid(&self) -> bool {
        content::is_hash(&self.id)
            && !self.history.is_empty()
            && self.history.len() <= 10000
            && self.history.iter().enumerate().all(|(index, revision)| {
                revision.number == index as u64 + 1
                    && super::valid_pack(&revision.pack)
                    && revision.locks.as_ref().is_none_or(|locks| {
                        locks.len() == revision.pack.mod_ids.len()
                            && revision
                                .pack
                                .mod_ids
                                .iter()
                                .all(|id| locks.get(id).is_some_and(|hash| content::is_hash(hash)))
                    })
            })
            && self.current().pack == self.pack
    }
}

fn error(e: impl std::fmt::Display) -> String {
    format!("MOD_IO: {e}")
}

pub(super) fn object_dir() -> PathBuf {
    crate::domain::config::default_directory().join("modpacks/objects")
}

pub(super) fn inspect(root: &Path, hash: &str) -> Result<(descriptor::Details, String), String> {
    if !content::is_hash(hash) {
        return Err("MOD_INVALID: 快照标识无效".into());
    }
    let dir = root.join(hash);
    let (text, details) = descriptor::read_details(&dir.join("effective.mod")).map_err(error)?;
    let files = content::inventory(&dir.join("content"), None)?;
    Ok((details, content::digest(&files, &text)?))
}

pub(super) fn verified(root: &Path, hash: &str) -> Result<descriptor::Details, String> {
    let (details, actual) = inspect(root, hash)?;
    if actual != hash {
        return Err(error("模组快照内容校验失败"));
    }
    Ok(details)
}

fn snapshot(root: &Path, entry: &Entry) -> Result<String, String> {
    let source = entry
        .content
        .as_ref()
        .ok_or_else(|| format!("MOD_MISSING: {}", entry.info.id))?;
    fs::create_dir_all(root).map_err(error)?;
    if source.is_dir()
        && fs::canonicalize(root)
            .map_err(error)?
            .starts_with(fs::canonicalize(source).map_err(error)?)
    {
        return Err("MOD_INVALID: 模组内容根包含快照目录".into());
    }
    let stage = tempfile::tempdir_in(root).map_err(error)?;
    let target = stage.path().join("content");
    fs::create_dir(&target).map_err(error)?;
    let files = content::inventory(source, Some(&target))?;
    if files != content::inventory(source, None)? {
        return Err(error("模组在锁定期间变化"));
    }
    let text = &entry.details.portable_text;
    let hash = content::digest(&files, text)?;
    let path = root.join(&hash);
    if path.exists() {
        verified(root, &hash)?;
        return Ok(hash);
    }
    super::atomic_write(&stage.path().join("effective.mod"), text.as_bytes()).map_err(error)?;
    fs::rename(stage.path(), &path).map_err(error)?;
    Ok(hash)
}

pub(super) fn lock(root: &Path, entries: &[Entry], pack: &Modpack) -> Result<Locks, String> {
    let mut locks = BTreeMap::new();
    for id in &pack.mod_ids {
        let entry = entries
            .iter()
            .find(|entry| &entry.info.id == id && entry.info.is_available)
            .ok_or_else(|| format!("MOD_MISSING: {id}"))?;
        locks.insert(id.clone(), snapshot(root, entry)?);
    }
    Ok(locks)
}

pub(super) fn restore_missing(
    root: &Path,
    entries: &[Entry],
    expected: &Locks,
) -> Result<Locks, String> {
    for (id, hash) in expected {
        if root.join(hash).try_exists().map_err(error)? {
            verified(root, hash)?;
            continue;
        }
        let entry = entries
            .iter()
            .find(|e| e.info.id == *id && e.info.is_available)
            .ok_or_else(|| format!("MOD_MISSING: {id}"))?;
        let source = entry
            .content
            .as_ref()
            .ok_or_else(|| format!("MOD_MISSING: {id}"))?;
        if content::digest(
            &content::inventory(source, None)?,
            &entry.details.portable_text,
        )? != *hash
            || snapshot(root, entry)? != *hash
        {
            return Err("MOD_INVALID: 本机模组内容与导入的锁定版本不匹配".into());
        }
    }
    Ok(expected.clone())
}

pub(super) fn entries(root: &Path, locks: &Locks) -> Result<Vec<Entry>, String> {
    locks
        .iter()
        .map(|(id, hash)| {
            let mut details = verified(root, hash)?;
            let path = root.join(hash).join("content");
            if details.dependencies.is_none() {
                if let Ok((_, inner)) = descriptor::read_details(&path.join("descriptor.mod")) {
                    details.dependencies = inner.dependencies;
                }
            }
            paradox::snapshot_entry(id, hash, path, details)
        })
        .collect()
}
