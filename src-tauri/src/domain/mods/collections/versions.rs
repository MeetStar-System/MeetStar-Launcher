use super::{invalid, Bundle, Origin, Preset, Record, INVALID};
use crate::domain::mods::content::is_hash;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Snapshot {
    pub version: String,
    pub hash: String,
    pub time: i64,
}

#[derive(Clone, Default, Debug, Serialize, Deserialize)]
pub(super) struct Versions {
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub current: Option<Snapshot>,
    #[serde(default)]
    pub history: Vec<Snapshot>,
}
impl Versions {
    pub fn empty(&self) -> bool {
        self.source.is_empty() && self.current.is_none() && self.history.is_empty()
    }
}
pub(super) fn root() -> PathBuf {
    crate::domain::config::default_directory().join("modpacks/collections")
}
pub(super) fn find<'a>(records: &'a [Record], id: &str) -> Result<&'a Origin, String> {
    records
        .iter()
        .filter_map(|r| r.origin.as_ref())
        .find(|o| o.info.id == id)
        .ok_or_else(|| INVALID.into())
}
fn store(dir: &Path, bundle: &Bundle) -> Result<Snapshot, String> {
    let bytes = serde_json::to_vec(bundle).map_err(invalid)?;
    let hash = format!("{:x}", Sha256::digest(&bytes));
    super::super::atomic_write(&dir.join(&hash), &bytes).map_err(|e| format!("MOD_IO: {e}"))?;
    Ok(Snapshot {
        version: bundle.info.version.clone(),
        hash,
        time: chrono::Utc::now().timestamp_millis(),
    })
}
pub(super) fn legacy(records: &[Record], origin: &Origin, game: &str) -> Result<Bundle, String> {
    let mut info = origin.info.clone();
    let prefix = format!("{} · ", info.name);
    let mut packs = vec![];
    for record in records {
        let Some(o) = record.origin.as_ref().filter(|o| o.info.id == info.id) else {
            continue;
        };
        let revision = record
            .history
            .iter()
            .find(|r| r.number == o.base)
            .ok_or(INVALID)?;
        let name = &revision.pack.name;
        packs.push(Preset {
            id: o.preset.clone(),
            name: name.strip_prefix(&prefix).unwrap_or(name).to_owned(),
            mods: revision.pack.mod_ids.clone(),
            locks: revision.locks.clone(),
        });
    }
    if !packs.iter().any(|p| p.id == info.default_pack_id) {
        info.default_pack_id = packs.first().ok_or(INVALID)?.id.clone()
    }
    let cover = info
        .cover_hash
        .as_ref()
        .and_then(|hash| super::metadata::covers(records).remove(hash));
    if cover.is_none() {
        info.cover_hash = None;
    }
    Ok(Bundle {
        format_version: 1,
        game_id: game.into(),
        info,
        packs,
        cover,
    })
}
pub(super) fn advance(dir: &Path, records: &[Record], bundle: &Bundle) -> Result<Versions, String> {
    let mut state = Versions::default();
    if let Ok(origin) = find(records, &bundle.info.id) {
        state = origin.versions.clone();
        if state.current.is_none() {
            let old = legacy(records, origin, &bundle.game_id)?;
            old.validate(&bundle.game_id)?;
            state.current = Some(store(dir, &old)?);
        }
    }
    let next = store(dir, bundle)?;
    if let Some(old) = state.current.take() {
        state
            .history
            .retain(|s| s.hash != old.hash && s.hash != next.hash);
        if old.hash != next.hash {
            state.history.insert(0, old);
        }
    }
    state.history.truncate(10);
    state.current = Some(next);
    Ok(state)
}
pub(super) fn restore(
    dir: &Path,
    origin: &Origin,
    game: &str,
    hash: &str,
) -> Result<Bundle, String> {
    if !is_hash(hash)
        || !origin
            .versions
            .history
            .iter()
            .chain(origin.versions.current.iter())
            .any(|h| h.hash == hash)
    {
        return Err(INVALID.into());
    }
    let path = dir.join(hash);
    let meta = std::fs::symlink_metadata(&path).map_err(invalid)?;
    if !meta.is_file() || meta.len() > 24 * 1024 * 1024 {
        return Err(INVALID.into());
    }
    let bytes = std::fs::read(path).map_err(invalid)?;
    if format!("{:x}", Sha256::digest(&bytes)) != hash {
        return Err(INVALID.into());
    }
    let b: Bundle = serde_json::from_slice(&bytes).map_err(invalid)?;
    b.validate(game)?;
    if b.info.id != origin.info.id {
        return Err(INVALID.into());
    }
    Ok(b)
}

pub(super) fn hashes(records: &[Record]) -> std::collections::BTreeSet<String> {
    records
        .iter()
        .filter_map(|r| r.origin.as_ref())
        .flat_map(|o| o.versions.history.iter().chain(o.versions.current.iter()))
        .filter(|h| is_hash(&h.hash))
        .map(|h| h.hash.clone())
        .collect()
}
