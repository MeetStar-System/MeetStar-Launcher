//! 当前配置与已保存整合包的只读预检。平台安装状态与锁定内容分别核实，不修改任务和快照。
//! 文件读取在库锁外执行，返回前核对修订；启动时仍由适配器重新校验。

use super::{content, kind_by_game, read_record, revisions, tasks, Entry, Kind, Modpack};
use serde::Serialize;
use std::{collections::HashMap, path::Path};

/// 启动前的可用性提示，配置损坏时由用户决定是否继续。
#[derive(Default, Serialize, PartialEq)]
pub(crate) struct LaunchHealth {
    pub(crate) unavailable: Vec<String>,
    pub(crate) incompatible: usize,
    pub(crate) unchecked: bool,
}

/// 按适配器读取当前启用配置，指定包的引用由启动时的写入守卫验证。
pub(crate) fn launch_health(
    kind: Kind,
    documents: &Path,
    version: Option<&str>,
) -> Result<LaunchHealth, String> {
    let dir = super::game_config::source(kind, documents);
    let mut incompatible = 0;
    let unavailable = match kind {
        Kind::Paradox(_) => super::paradox::unavailable(&dir, version, &mut incompatible)?,
        Kind::Cities => {
            super::cgsf::load(&dir.join("userGameState.cgs"))?;
            Vec::new()
        }
    };
    Ok(LaunchHealth {
        unavailable,
        incompatible,
        unchecked: false,
    })
}

impl LaunchHealth {
    /// 读取失败与首次没有启用配置分开显示。
    pub(crate) fn unreadable(reason: String) -> Self {
        crate::logging::warn("launch", &format!("未能检查当前启用配置：{reason}"));
        Self {
            unchecked: true,
            ..Default::default()
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Item {
    #[serde(skip_serializing_if = "Option::is_none")]
    revision: Option<String>,
    subscribed: Option<bool>,
    subscription_error: Option<String>,
    id: String,
    status: &'static str,
    expected: Option<String>,
    actual: Option<String>,
    task_id: Option<String>,
    detail: Option<String>,
}

fn inspect(
    item: &mut Item,
    root: &Path,
    entry: Option<&Entry>,
    warning: Option<&String>,
    inventories: &mut HashMap<std::path::PathBuf, content::Inventory>,
) -> Result<&'static str, String> {
    if let Some(hash) = &item.expected {
        if root
            .join(hash)
            .try_exists()
            .map_err(|e| format!("MOD_IO: {e}"))?
        {
            let (_, actual) = revisions::inspect(root, hash)?;
            if actual == *hash {
                return Ok("verified");
            }
            item.actual = Some(actual);
            return Ok("damaged");
        }
    }
    let Some(entry) = entry.filter(|e| e.info.is_available) else {
        return match warning {
            Some(reason) => Err(reason.clone()),
            None => Ok("missing"),
        };
    };
    let Some(hash) = &item.expected else {
        return Ok("installed");
    };
    let source = entry
        .content
        .as_ref()
        .ok_or_else(|| format!("MOD_MISSING: {}", item.id))?;
    let files = match inventories.entry(source.clone()) {
        std::collections::hash_map::Entry::Occupied(slot) => slot.into_mut(),
        std::collections::hash_map::Entry::Vacant(slot) => {
            slot.insert(content::inventory(source, None)?)
        }
    };
    let actual = content::digest(files, &entry.details.portable_text)?;
    let matches = actual == *hash;
    item.actual = Some(actual);
    Ok(if matches { "recoverable" } else { "mismatch" })
}

/// 逐项核对来源与锁定内容，草稿或修订过期时拒绝返回旧结果。
pub fn check(game: &str, documents: &Path, pack: &Modpack) -> Result<impl Serialize, String> {
    let kind = kind_by_game(game)?;
    let record = read_record(kind, &pack.name)?;
    let stale = "MOD_INVALID: 整合包已修改，请刷新后重试";
    if record.pack != *pack {
        return Err(stale.into());
    }
    let mut items = inspect_pack(game, documents, kind, pack, record.current().locks.as_ref())?;
    let latest = read_record(kind, &pack.name)?;
    if latest.id != record.id || latest.current().number != record.current().number {
        return Err(stale.into());
    }
    let revision = format!("{}:{}", record.id, record.current().number);
    let subscriptions = if items
        .iter()
        .any(|i| i.status == "missing" && i.id.starts_with("steam:"))
    {
        super::online::cached_subscriptions(kind.app_id())
    } else {
        Ok(None)
    };
    for item in &mut items {
        item.revision = Some(revision.clone());
        if let Some(id) = item.id.strip_prefix("steam:") {
            match &subscriptions {
                Ok(Some(ids)) => item.subscribed = Some(ids.iter().any(|v| v == id)),
                Err(e) => item.subscription_error = Some(e.clone()),
                _ => {}
            }
        }
    }
    Ok(items)
}

#[derive(Serialize)]
pub(crate) struct Tracked {
    added: usize,
    reused: usize,
    skipped: usize,
}

/// 只接受用户预检时选中的平台引用，检查失败或修订过期时不创建任务。
pub(crate) fn missing(
    game: &str,
    documents: &Path,
    pack: &Modpack,
    revision: &str,
    ids: &[String],
) -> Result<Vec<String>, String> {
    let kind = kind_by_game(game)?;
    let record = read_record(kind, &pack.name)?;
    let selected: std::collections::HashSet<_> = ids.iter().collect();
    if record.pack != *pack
        || revision != format!("{}:{}", record.id, record.current().number)
        || ids.len() > 2000
        || ids.len() != selected.len()
        || !ids.iter().all(|id| pack.mod_ids.contains(id))
    {
        return Err("MOD_INVALID: 请重新检查整合包".into());
    }
    Ok(
        inspect_pack(game, documents, kind, pack, record.current().locks.as_ref())?
            .into_iter()
            .filter(|i| {
                i.status == "missing"
                    && selected.contains(&i.id)
                    && (i.id.starts_with("steam:") || i.id.starts_with("paradox:"))
            })
            .map(|i| i.id)
            .collect(),
    )
}

/// 调用者持有库锁。并发修改或任务写入失败时保留原任务。
pub(crate) fn track(
    lib: &super::Library,
    game: &str,
    pack: &Modpack,
    revision: &str,
    eligible: &[String],
    requested: usize,
) -> Result<Tracked, String> {
    let (_, kind) = super::require_game(lib, game)?;
    let record = read_record(kind, &pack.name)?;
    if record.pack != *pack || revision != format!("{}:{}", record.id, record.current().number) {
        return Err("MOD_INVALID: 请重新检查整合包".into());
    }
    let added = tasks::track_batch(
        game,
        &eligible.iter().map(String::as_str).collect::<Vec<_>>(),
    )?;
    Ok(Tracked {
        added,
        reused: eligible.len() - added,
        skipped: requested - eligible.len(),
    })
}

pub(super) fn inspect_pack(
    game: &str,
    documents: &Path,
    kind: Kind,
    pack: &Modpack,
    locks: Option<&revisions::Locks>,
) -> Result<Vec<Item>, String> {
    let tracked = tasks::tracked(game)?;
    let (entries, warnings) =
        tasks::scan_game(game, documents).unwrap_or_else(|reason| (vec![], vec![reason]));
    let entries: HashMap<_, _> = entries
        .iter()
        .map(|entry| (&entry.info.id, entry))
        .collect();
    let root = revisions::object_dir();
    let mut inventories = HashMap::new();
    let mut items = Vec::new();
    for id in &pack.mod_ids {
        // 城市天际线按真实安装目录启动，历史快照不参与就绪判断。
        let expected = locks
            .filter(|_| matches!(kind, Kind::Paradox(_)))
            .and_then(|locks| locks.get(id))
            .cloned();
        let mut item = Item {
            revision: None,
            subscribed: None,
            subscription_error: None,
            id: id.clone(),
            status: "unknown",
            expected,
            actual: None,
            task_id: tracked.get(id).cloned(),
            detail: None,
        };
        match inspect(
            &mut item,
            &root,
            entries.get(id).copied(),
            warnings.first(),
            &mut inventories,
        ) {
            Ok(status) => item.status = status,
            Err(reason) => item.detail = Some(reason),
        }
        items.push(item);
    }
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::mods::{descriptor, paradox};
    use std::fs;

    fn item() -> Item {
        Item {
            revision: None,
            subscribed: None,
            subscription_error: None,
            id: "steam:123".into(),
            status: "unknown",
            expected: None,
            actual: None,
            task_id: None,
            detail: None,
        }
    }

    #[test]
    fn failed_scan_is_not_a_missing_reference() {
        let dir = tempfile::tempdir().unwrap();
        let mut cache = HashMap::new();
        assert_eq!(
            inspect(&mut item(), dir.path(), None, None, &mut cache).unwrap(),
            "missing"
        );
        assert_eq!(
            inspect(
                &mut item(),
                dir.path(),
                None,
                Some(&"denied".into()),
                &mut cache
            )
            .unwrap_err(),
            "denied"
        );
    }

    #[test]
    fn checks_and_restores_only_the_requested_content() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source");
        let root = dir.path().join("snapshots");
        fs::create_dir(&source).unwrap();
        let file = source.join("events.txt");
        fs::write(&file, "initial").unwrap();
        let descriptor = dir.path().join("test.mod");
        fs::write(&descriptor, "name=\"test\"").unwrap();
        let (_, details) = descriptor::read_details(&descriptor).unwrap();
        let hash = content::digest(
            &content::inventory(&source, None).unwrap(),
            &details.portable_text,
        )
        .unwrap();
        let mut row = item();
        let entry = paradox::snapshot_entry(&row.id, &hash, source, details).unwrap();
        let entries = [entry];
        let probe = |row: &mut Item| {
            inspect(row, &root, entries.first(), None, &mut HashMap::new()).unwrap()
        };
        assert_eq!(probe(&mut row), "installed");
        row.expected = Some(hash.clone());
        assert_eq!(probe(&mut row), "recoverable");
        let expected = revisions::Locks::from([(row.id.clone(), hash.clone())]);
        fs::write(&file, "changed").unwrap();
        assert_eq!(probe(&mut row), "mismatch");
        assert!(revisions::restore_missing(&root, &entries, &expected).is_err());
        assert!(!root.exists());
        fs::write(&file, "initial").unwrap();
        assert_eq!(
            revisions::restore_missing(&root, &entries, &expected).unwrap(),
            expected
        );
        fs::write(&file, "changed").unwrap();
        assert_eq!(probe(&mut row), "verified");
        assert_eq!(
            revisions::restore_missing(&root, &[], &expected).unwrap(),
            expected
        );
        fs::write(root.join(hash).join("content/events.txt"), "broken").unwrap();
        assert_eq!(probe(&mut row), "damaged");
        assert!(revisions::restore_missing(&root, &entries, &expected).is_err());
    }
}
