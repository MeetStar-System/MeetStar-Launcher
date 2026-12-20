//! 模组下载业务关联，通用下载器负责传输，宿主登记来源和安装结果。

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

static STORE: Mutex<()> = Mutex::new(());

use std::collections::hash_map;
use std::collections::HashMap;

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
    #[serde(default)]
    pub download_url: Option<String>,
}

fn error(e: impl std::fmt::Display) -> String {
    format!("MOD_IO: {e}")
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
    if !matches!(source, "direct" | "steam" | "paradox")
        || (source != "direct" && !super::manifest::numeric_id(item_id))
        || (source == "direct"
            && !local_name
                .as_deref()
                .is_some_and(|name| name.len() <= 100 && super::import::portable_component(name)))
    {
        return Err("MOD_INVALID: 下载任务来源或标识无效".into());
    }
    let _guard = STORE.lock().map_err(error)?;
    let mut tasks = read()?;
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
        download_url,
    };
    tasks.push(task.clone());
    write(&tasks)?;
    Ok(task)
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
    let mut scans: HashMap<String, Vec<super::InstalledMod>> = HashMap::new();
    for task in &mut tasks {
        task.has_archive = task.source == "direct" && archive(&task.id)?.is_file();
        if task.source == "direct" {
            continue;
        }
        let entries = match scans.entry(task.game.clone()) {
            hash_map::Entry::Occupied(entries) => entries.get().clone(),
            hash_map::Entry::Vacant(slot) => {
                let entries = scan_game(slot.key(), documents);
                slot.insert(entries.clone());
                entries
            }
        };
        let id = format!("{}:{}", task.source, task.item_id);
        task.installed_id = entries
            .iter()
            .find(|entry| entry.id == id && entry.is_available)
            .map(|entry| entry.id.clone());
    }
    Ok(tasks)
}

/// 按游戏名扫描平台条目；游戏未适配或扫描失败按空处理，保留任务原状态。
fn scan_game(game: &str, documents: &Path) -> Vec<super::InstalledMod> {
    let scanned = match super::mod_kind_for(game) {
        Ok(Some(super::Kind::Hoi4)) => super::hoi4::scan(&super::hoi4::data_dir(documents)),
        Ok(Some(super::Kind::Cities)) => super::cs::scan_user_only(),
        _ => return Vec::new(),
    };
    match scanned {
        Ok((entries, _)) => entries.into_iter().map(|entry| entry.info).collect(),
        Err(_) => Vec::new(),
    }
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
    task.installed_id = installed_id;
    task.error = failure;
    write(&tasks)
}

/// 删除业务跟踪记录，已安装模组不受影响。
pub fn forget(id: &str) -> Result<(), String> {
    let _guard = STORE.lock().map_err(error)?;
    let mut tasks = read()?;
    tasks.retain(|task| task.id != id);
    write(&tasks)
}
