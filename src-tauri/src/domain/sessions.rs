//! 仅跟踪宿主直接启动的游戏。用单调时钟计时，墙钟只用于展示和匹配 Steam 解锁时间。
//! 进程中断时沿用最后一次检查点，禁止用下次启动时间推算离线时长。
use super::{config, mods};
use crate::bus::{
    self,
    event::{Event, SESSIONS_CHANGED},
};
use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Record {
    #[serde(default)]
    instance_id: Option<String>,
    name: String,
    started_at: i64,
    ended_at: Option<i64>,
    duration_ms: u64,
    exit_code: Option<i32>,
    sync: String,
    achievements: Vec<Achievement>,
    #[serde(skip)]
    clock: Option<Instant>,
    #[serde(skip_deserializing)]
    running: bool,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Achievement {
    pub(crate) id: String,
    pub(crate) title: String,
    pub(crate) unlocked_at: i64,
}

type WindowAction = Box<dyn Fn(bool) + Send + Sync>;
static WINDOW: OnceLock<WindowAction> = OnceLock::new();
static RECORDS: Mutex<Option<Vec<Record>>> = Mutex::new(None);

/// 宿主装配时注册窗口操作，测试和工作进程不访问玩家文件。
pub(crate) fn install(action: WindowAction) {
    if WINDOW.set(action).is_err() {
        crate::logging::warn("sessions", "窗口回调已注册");
    }
}

fn load(path: &Path) -> Result<Vec<Record>, String> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.to_string()),
    };
    let mut rows: Vec<Record> = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    for row in &mut rows {
        if row.sync == "pending" {
            row.sync = "unavailable".into();
        }
    }
    Ok(rows)
}

fn access<T>(save: bool, action: impl FnOnce(&mut Vec<Record>) -> T) -> Result<T, String> {
    let mut state = RECORDS.lock().map_err(|e| e.to_string())?;
    let path = config::default_directory().join("sessions.json");
    if state.is_none() {
        *state = Some(load(&path)?);
    }
    let rows = state.as_mut().unwrap();
    for row in rows.iter_mut() {
        if let Some(clock) = row.clock {
            row.duration_ms = clock.elapsed().as_millis() as u64;
        }
    }
    let value = action(rows);
    if save {
        let bytes = serde_json::to_vec(rows).map_err(|e| e.to_string())?;
        mods::atomic_write(&path, &bytes).map_err(|e| e.to_string())?;
    }
    Ok(value)
}

/// 最新记录排在前面。未找到游戏返回空列表，损坏或不可读时返回错误。
pub(crate) fn list(name: &str, instance_id: &str) -> Result<Vec<Record>, String> {
    access(false, |rows| {
        rows.iter()
            .rev()
            .filter(|r| {
                r.instance_id
                    .as_deref()
                    .map_or(r.name == name, |id| id == instance_id)
            })
            .cloned()
            .collect()
    })
}

fn report(result: Result<(), String>) {
    if let Err(e) = result {
        crate::logging::error("sessions", &e)
    }
}

/// 退出时只更新已加载且仍有游戏运行的记录。
pub(crate) fn checkpoint() {
    if running() {
        report(access(true, |_| ()));
    }
}

/// 托盘线程执行前再次核对，避免秒退或并发启动留下过期窗口动作。
pub(crate) fn running() -> bool {
    RECORDS
        .lock()
        .is_ok_and(|s| s.as_ref().is_some_and(|v| v.iter().any(|r| r.running)))
}

fn changed(name: &str, started_at: i64, finished: bool) {
    bus::publish(Event::host(
        SESSIONS_CHANGED,
        &serde_json::json!({"name":name,"startedAt":started_at,"finished":finished}),
    ));
}

pub(crate) struct Session {
    index: usize,
    name: String,
    started_at: i64,
    #[cfg(all(windows, feature = "accounts"))]
    steam: Option<(u32, u32, std::path::PathBuf)>,
    stop: std::sync::mpsc::Sender<()>,
}

/// 仅在子进程创建成功后调用。记录不可读时保留原文件，游戏照常运行。
pub(crate) fn begin(
    name: &str,
    instance_id: &str,
    app_id: u32,
    exe_path: &Path,
) -> Option<Session> {
    let window = WINDOW.get()?;
    let started_at = chrono::Utc::now().timestamp_millis();
    let clock = Instant::now();
    let mut index = None;
    report(access(true, |rows| {
        index = Some(rows.len());
        rows.push(Record {
            instance_id: Some(instance_id.into()),
            name: name.into(),
            started_at,
            ended_at: None,
            duration_ms: 0,
            exit_code: None,
            sync: if app_id == 0 {
                "unsupported"
            } else {
                "pending"
            }
            .into(),
            achievements: vec![],
            clock: Some(clock),
            running: true,
        });
    }));
    let index = index?;
    let (stop, rx) = std::sync::mpsc::channel();
    let game = name.to_owned();
    std::thread::spawn(move || {
        changed(&game, started_at, false);
        if !matches!(
            rx.recv_timeout(Duration::from_secs(2)),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout)
        ) {
            return;
        }
        if running() {
            window(true);
        }
        while let Err(std::sync::mpsc::RecvTimeoutError::Timeout) =
            rx.recv_timeout(Duration::from_secs(30))
        {
            checkpoint();
        }
    });
    #[cfg(all(windows, feature = "accounts"))]
    // 启动时只捕获账号，磁盘清单核对移到游戏退出之后，避免拖延进程等待。
    let steam = if app_id != 0 {
        super::account::steam_worker::active_user().map(|user| (app_id, user, exe_path.to_owned()))
    } else {
        None
    };
    #[cfg(not(all(windows, feature = "accounts")))]
    let _ = exe_path;
    Some(Session {
        index,
        name: name.into(),
        started_at,
        stop,
        #[cfg(all(windows, feature = "accounts"))]
        steam,
    })
}

fn within_session(mut items: Vec<Achievement>, start: i64, end: i64) -> Vec<Achievement> {
    items.retain(|a| a.unlocked_at >= start / 1000 * 1000 && a.unlocked_at <= end);
    let mut seen = std::collections::HashSet::new();
    items.retain(|a| seen.insert(a.id.clone()));
    items.sort_by_key(|a| a.unlocked_at);
    items
}

impl Session {
    /// 等待失败时留下中断标记，最后一个游戏结束后才允许恢复窗口。
    pub(crate) fn finish(self, code: Option<i32>) {
        let end = chrono::Utc::now().timestamp_millis();
        let _ = self.stop.send(());
        let mut pending = false;
        report(access(true, |rows| {
            let row = &mut rows[self.index];
            row.clock = None;
            row.running = false;
            row.exit_code = code;
            row.ended_at = code.map(|_| end);
            pending = row.sync == "pending";
        }));
        if !running() {
            if let Some(window) = WINDOW.get() {
                window(false);
            }
        }
        changed(&self.name, self.started_at, !pending);
        if !pending {
            return;
        }
        #[cfg(all(windows, feature = "accounts"))]
        let result = self
            .steam
            .filter(|(id, _, path)| {
                code.is_some() && super::steam::resolve_app_id(&path.to_string_lossy()) == *id
            })
            .and_then(|(id, user, _)| {
                super::account::steam_worker::achievements(id, user)
                    .map_err(|_| crate::logging::warn("sessions", "Steam 成就读取失败"))
                    .ok()
            });
        #[cfg(not(all(windows, feature = "accounts")))]
        let result: Option<Vec<Achievement>> = None;
        report(access(true, |rows| {
            let row = &mut rows[self.index];
            if let Some(items) = result {
                row.sync = if items.iter().any(|item| item.unlocked_at == 0) {
                    "partial"
                } else {
                    "synced"
                }
                .into();
                row.achievements = within_session(items, self.started_at, end);
            } else {
                row.sync = "unavailable".into();
            }
        }));
        changed(&self.name, self.started_at, true);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn interrupted_session_keeps_checkpoint() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sessions.json");
        assert!(load(&path).unwrap().is_empty());
        std::fs::write(&path, b"broken").unwrap();
        assert!(load(&path).is_err());
        std::fs::write(&path,br#"[{"name":"game","startedAt":1,"durationMs":30000,"running":true,"sync":"pending","achievements":[]}]"#).unwrap();
        let row = load(&path).unwrap().remove(0);
        assert!(!row.running);
        assert_eq!(row.duration_ms, 30000);
        assert_eq!(row.sync, "unavailable");
    }
    #[test]
    fn filters_duplicate_and_out_of_session_unlocks() {
        let items = [1000, 2000, 2000, 4000].map(|time| Achievement {
            id: time.to_string(),
            title: String::new(),
            unlocked_at: time,
        });
        let result = within_session(items.to_vec(), 2001, 3500);
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].unlocked_at, 2000);
    }
}
