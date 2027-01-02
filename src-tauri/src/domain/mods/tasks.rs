//! 模组下载业务关联，通用下载器负责传输，宿主登记来源和安装结果。

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

static STORE: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub game: String,
    pub source: String,
    pub item_id: String,
    pub local_name: Option<String>,
    pub installed_id: Option<String>,
    pub error: Option<String>,
    pub has_archive: bool,
    #[serde(default, skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub scan_error: Option<String>,
    #[serde(default)]
    pub download_url: Option<String>,
}

fn error(e: impl std::fmt::Display) -> String {
    format!("MOD_IO: {e}")
}
fn changed(id: Option<&str>) {
    use crate::bus::event::{Event, MODTASKS_CHANGED};
    crate::bus::publish(Event::host(
        MODTASKS_CHANGED,
        &serde_json::json!({"taskId":id}),
    ));
}

fn root() -> PathBuf {
    crate::domain::config::default_directory().join("mod-tasks")
}
fn path() -> PathBuf {
    root().join("tasks.json")
}
fn read() -> Result<Vec<Task>, String> {
    match fs::read(path()) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(error),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(error(e)),
    }
}
fn write(tasks: &[Task]) -> Result<(), String> {
    super::atomic_write(&path(), &serde_json::to_vec_pretty(tasks).map_err(error)?).map_err(error)
}

pub(crate) fn archive(id: &str) -> Result<PathBuf, String> {
    if !super::content::is_hash(id) {
        return Err("MOD_INVALID: 下载任务 ID 无效".into());
    }
    Ok(root().join(format!("{id}.zip")))
}

/// 登记直链或外部平台跟踪任务。
pub fn register(
    game: &str,
    source: &str,
    item_id: &str,
    local_name: Option<String>,
    download_url: Option<String>,
) -> Result<Task, String> {
    let _guard = STORE.lock().map_err(error)?;
    let mut tasks = read()?;
    let before = tasks.len();
    let task = stage(&mut tasks, game, source, item_id, local_name, download_url)?;
    if tasks.len() != before {
        write(&tasks)?;
        drop(_guard);
        changed(Some(&task.id));
    }
    Ok(task)
}

fn stage(
    tasks: &mut Vec<Task>,
    game: &str,
    source: &str,
    item_id: &str,
    local_name: Option<String>,
    download_url: Option<String>,
) -> Result<Task, String> {
    if !matches!(source, "direct" | "steam" | "paradox")
        || (source != "direct" && !super::manifest::numeric_id(item_id))
        || (source == "direct"
            && !local_name
                .as_deref()
                .is_some_and(|name| name.len() <= 100 && super::import::portable_component(name)))
    {
        return Err("MOD_INVALID: 下载任务来源或标识无效".into());
    }
    if source != "direct" {
        if let Some(existing) = tasks
            .iter()
            .find(|task| task.game == game && task.source == source && task.item_id == item_id)
        {
            return Ok(existing.clone());
        }
    }
    if tasks.len() >= 2000 {
        return Err("MOD_INVALID: 下载任务数量超限".into());
    }
    let id = format!(
        "{:x}",
        Sha256::digest(format!(
            "{game}:{source}:{item_id}:{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ))
    );
    let task = Task {
        id,
        game: game.into(),
        source: source.into(),
        item_id: item_id.into(),
        local_name,
        installed_id: None,
        error: None,
        has_archive: false,
        scan_error: None,
        download_url,
    };
    tasks.push(task.clone());
    Ok(task)
}

// 只修改内存副本。所有条目通过验证后才替换存储文件。
pub(super) fn track_batch(game: &str, ids: &[&str]) -> Result<usize, String> {
    let _guard = STORE.lock().map_err(error)?;
    let added = stage_batch(read()?, game, ids, write)?;
    drop(_guard);
    if added > 0 {
        changed(None);
    }
    Ok(added)
}

fn stage_batch(
    mut tasks: Vec<Task>,
    game: &str,
    ids: &[&str],
    commit: impl FnOnce(&[Task]) -> Result<(), String>,
) -> Result<usize, String> {
    let before = tasks.len();
    for id in ids {
        let (source, item) = id.split_once(':').ok_or("MOD_INVALID: 条目来源无效")?;
        stage(&mut tasks, game, source, item, None, None)?;
    }
    let added = tasks.len() - before;
    if added > 0 {
        commit(&tasks)?;
    }
    Ok(added)
}

#[cfg(test)]
#[test]
fn batch_reuses_existing_and_commits_once() {
    let mut saved = vec![];
    let ids = ["steam:1", "paradox:1", "steam:1"];
    assert_eq!(
        stage_batch(vec![], "game", &ids, |v| {
            saved = v.to_vec();
            Ok(())
        })
        .unwrap(),
        2
    );
    assert_eq!(
        stage_batch(saved.clone(), "game", &ids, |_| panic!()).unwrap(),
        0
    );
    assert!(stage_batch(
        vec![saved[0].clone(); 1999],
        "game",
        &["steam:2", "steam:3"],
        |_| panic!()
    )
    .is_err());
    assert!(stage_batch(saved, "game", &["steam:2"], |_| Err("MOD_IO".into())).is_err());
}

/// 列出任务，暂存文件和平台安装状态以本机扫描为准；按任务涉及的游戏
/// 各扫描一次，避免无关游戏的扫描成本。
pub fn list(documents: &Path) -> Result<Vec<Task>, String> {
    let mut tasks = {
        let _guard = STORE.lock().map_err(error)?;
        read()?
    };
    if tasks.is_empty() {
        return Ok(tasks);
    }
    let mut scans = HashMap::new();
    for task in &mut tasks {
        task.has_archive = task.source == "direct" && archive(&task.id)?.is_file();
        if task.source == "direct" {
            continue;
        }
        let scan = scans
            .entry(task.game.clone())
            .or_insert_with(|| scan_game(&task.game, documents));
        let id = format!("{}:{}", task.source, task.item_id);
        match scan {
            Ok((entries, _))
                if entries
                    .iter()
                    .any(|e| e.info.id == id && e.info.is_available) =>
            {
                task.installed_id = Some(id)
            }
            Ok((_, warnings)) if warnings.is_empty() => task.installed_id = None,
            Ok((_, warnings)) => task.scan_error = warnings.first().cloned(),
            Err(reason) => task.scan_error = Some(reason.clone()),
        }
    }
    Ok(tasks)
}

pub(super) fn scan_game(
    game: &str,
    documents: &Path,
) -> Result<(Vec<super::Entry>, Vec<String>), String> {
    match super::mod_kind_for(game)? {
        Some(super::Kind::Paradox(p)) => super::paradox::scan(p, &p.data_dir(documents)),
        Some(super::Kind::Cities) => super::cs::scan_game(game),
        None => Err("MOD_UNSUPPORTED: 游戏未适配模组扫描".into()),
    }
}

pub(super) fn tracked(game: &str) -> Result<HashMap<String, String>, String> {
    let _guard = STORE.lock().map_err(error)?;
    Ok(read()?
        .into_iter()
        .filter(|t| t.game == game && t.source != "direct")
        .map(|t| (format!("{}:{}", t.source, t.item_id), t.id))
        .collect())
}

pub fn get(id: &str) -> Result<Task, String> {
    let _guard = STORE.lock().map_err(error)?;
    read()?
        .into_iter()
        .find(|task| task.id == id)
        .ok_or_else(|| "MOD_INVALID: 下载任务不存在".into())
}

pub fn mark(id: &str, installed_id: Option<String>, failure: Option<String>) -> Result<(), String> {
    let _guard = STORE.lock().map_err(error)?;
    let mut tasks = read()?;
    let task = tasks
        .iter_mut()
        .find(|task| task.id == id)
        .ok_or("MOD_INVALID: 下载任务不存在")?;
    if task.installed_id == installed_id && task.error == failure {
        return Ok(());
    }
    task.installed_id = installed_id;
    task.error = failure;
    write(&tasks)?;
    drop(_guard);
    changed(Some(id));
    Ok(())
}

/// 删除业务跟踪记录，已安装模组不受影响。
pub fn forget(id: &str) -> Result<(), String> {
    let _guard = STORE.lock().map_err(error)?;
    let mut tasks = read()?;
    let before = tasks.len();
    tasks.retain(|task| task.id != id);
    if before == tasks.len() {
        return Ok(());
    }
    write(&tasks)?;
    drop(_guard);
    changed(Some(id));
    Ok(())
}
