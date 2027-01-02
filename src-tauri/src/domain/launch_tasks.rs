//! 宿主会话内的启动队列。只串行准备阶段，游戏运行期间不占队列。
//! 锁内不访问游戏库、不等待系统授权、不发布事件。快照不包含路径、参数及日志原文。

use super::{memory::Report, mods::preflight::LaunchHealth};
use crate::bus::{
    self,
    event::{Event, LAUNCH_TASKS_CHANGED},
};
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    sync::{Condvar, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Copy, PartialEq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Stage {
    Queued,
    Checking,
    AwaitingConfirmation,
    Optimizing,
    ApplyingMods,
    Starting,
    Running,
    Completed,
    Failed,
    Cancelled,
}
use Stage::*;
impl Stage {
    fn cancellable(self) -> bool {
        matches!(self, Queued | Checking | AwaitingConfirmation | Optimizing)
    }
    fn preparing(self) -> bool {
        self.cancellable() || matches!(self, ApplyingMods | Starting)
    }
    fn terminal(self) -> bool {
        !self.preparing() && self != Running
    }
}

#[derive(Clone, Serialize)]
struct Warning {
    revision: u64,
    unavailable: usize,
    incompatible: usize,
    unchecked: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Task {
    id: u64,
    name: String,
    stage: Stage,
    started_at: u64,
    updated_at: u64,
    warning: Option<Warning>,
    memory: Option<Report>,
    error_code: Option<String>,
    exit_code: Option<i32>,
    diagnosis: Option<&'static str>,
    #[serde(skip)]
    path: PathBuf,
}

/// 同一宿主内版本递增，异步订阅者按版本丢弃迟到快照。
#[derive(Clone, Default, Serialize)]
pub(crate) struct Snapshot {
    revision: u64,
    tasks: Vec<Task>,
    #[serde(skip)]
    stopped: bool,
}
static STATE: Mutex<Snapshot> = Mutex::new(Snapshot {
    revision: 0,
    tasks: Vec::new(),
    stopped: false,
});
static WAKE: Condvar = Condvar::new();
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
impl Snapshot {
    fn enqueue(&mut self, name: String, path: PathBuf) -> Result<u64, String> {
        if self.stopped
            || self
                .tasks
                .iter()
                .any(|t| !t.stage.terminal() && t.path == path)
        {
            return Err("APP_ALREADY_RUNNING: 游戏正在启动或运行".into());
        }
        let id = self.revision + 1;
        let at = now();
        self.tasks.push(Task {
            id,
            name,
            path,
            stage: Queued,
            started_at: at,
            updated_at: at,
            warning: None,
            memory: None,
            error_code: None,
            exit_code: None,
            diagnosis: None,
        });
        Ok(id)
    }
    fn change(&mut self, id: u64, apply: impl FnOnce(&mut Task, u64) -> bool) -> bool {
        let Some(task) = self.tasks.iter_mut().find(|t| t.id == id) else {
            return false;
        };
        if task.stage.terminal() || !apply(task, self.revision + 1) {
            return false;
        }
        task.updated_at = now();
        if task.stage != AwaitingConfirmation {
            task.warning = None
        }
        true
    }
    fn commit(&mut self) {
        self.revision += 1;
        if self.tasks.iter().filter(|t| t.stage.terminal()).count() > 30 {
            let index = self
                .tasks
                .iter()
                .enumerate()
                .filter(|(_, t)| t.stage.terminal())
                .min_by_key(|(_, t)| t.updated_at)
                .unwrap()
                .0;
            self.tasks.remove(index);
        }
    }
}
fn update(change: impl FnOnce(&mut Snapshot) -> bool) -> bool {
    let snapshot = {
        let mut state = STATE.lock().unwrap_or_else(|e| e.into_inner());
        if !change(&mut state) {
            return false;
        }
        state.commit();
        state.clone()
    };
    WAKE.notify_all();
    bus::publish(Event::host(LAUNCH_TASKS_CHANGED, &snapshot));
    true
}
fn change(id: u64, apply: impl FnOnce(&mut Task, u64) -> bool) -> bool {
    update(|s| s.change(id, apply))
}

/// 修改实例前检查所有同路径的准备任务。
pub(crate) fn preparing(path: &Path) -> bool {
    STATE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .tasks
        .iter()
        .any(|t| t.stage.preparing() && t.path == path)
}

/// 读取当前会话内的任务和最近终态。
pub(crate) fn snapshot() -> Snapshot {
    STATE.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

/// 入队后等待排头。取消返回空，重复路径沿用运行冲突错误。
pub(crate) fn acquire(name: String, path: PathBuf) -> Result<Option<u64>, String> {
    let mut result = Ok(0);
    update(|s| {
        result = s.enqueue(name, path);
        result.is_ok()
    });
    let id = result?;
    let mut state = STATE.lock().unwrap_or_else(|e| e.into_inner());
    loop {
        if !state.tasks.iter().any(|t| t.id == id && t.stage == Queued) {
            return Ok(None);
        }
        if state
            .tasks
            .iter()
            .find(|t| t.stage.preparing())
            .is_some_and(|t| t.id == id)
        {
            break;
        }
        state = WAKE.wait(state).unwrap_or_else(|e| e.into_inner());
    }
    drop(state);
    Ok(advance(id, Checking).then_some(id))
}

/// 执行阶段转换。取消或迟到的回调返回 false，调用方停止后续工作。
pub(crate) fn advance(id: u64, next: Stage) -> bool {
    change(id, |t, _| {
        if !matches!(
            (t.stage, next),
            (Queued, Checking)
                | (Checking, Optimizing | ApplyingMods | Starting)
                | (Optimizing, Checking)
                | (ApplyingMods, Starting)
                | (Starting, Running)
        ) {
            return false;
        }
        t.stage = next;
        true
    })
}

/// 警告只暴露数量，确认后调用方重新读取本地引用进行比较。
pub(crate) fn confirm(id: u64, health: &LaunchHealth) -> bool {
    if !change(id, |t, revision| {
        if t.stage != Checking {
            return false;
        }
        t.stage = AwaitingConfirmation;
        t.warning = Some(Warning {
            revision,
            unchecked: health.unchecked,
            unavailable: health.unavailable.len(),
            incompatible: health.incompatible,
        });
        true
    }) {
        return false;
    }
    let mut state = STATE.lock().unwrap_or_else(|e| e.into_inner());
    loop {
        match state.tasks.iter().find(|t| t.id == id).map(|t| t.stage) {
            Some(AwaitingConfirmation) => {
                state = WAKE.wait(state).unwrap_or_else(|e| e.into_inner())
            }
            Some(Checking) => return true,
            _ => return false,
        }
    }
}

/// 过期的决定不改变当前轮次。
pub(crate) fn decide(id: u64, proceed: bool, revision: u64) -> bool {
    change(id, |t, _| {
        if !t.warning.as_ref().is_some_and(|w| w.revision == revision) {
            return false;
        }
        t.stage = if proceed { Checking } else { Cancelled };
        true
    })
}

/// 模组写入开始后拒绝取消，已取消的请求可安全重试。
pub(crate) fn cancel(id: u64) -> bool {
    change(id, |t, _| {
        if !t.stage.cancellable() {
            return false;
        }
        t.stage = Cancelled;
        true
    }) || STATE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .tasks
        .iter()
        .any(|t| t.id == id && t.stage == Cancelled)
}

/// 系统操作不可中断，期间取消则丢弃结果。
pub(crate) fn optimized(id: u64, report: Report) -> bool {
    change(id, |t, _| {
        if t.stage != Optimizing {
            return false;
        }
        t.memory = Some(report);
        t.stage = Checking;
        true
    })
}

/// 在写入前验证入队时的规范路径，防止条目被替换。
pub(crate) fn matches_path(id: u64, path: &Path) -> bool {
    STATE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .tasks
        .iter()
        .any(|t| t.id == id && t.path == path)
}

/// 只记录稳定错误码，保留已创建的游戏进程状态。
pub(crate) fn fail(id: u64, error: &str) {
    change(id, |t, _| {
        if !t.stage.preparing() {
            return false;
        }
        t.stage = Failed;
        t.error_code = error
            .split_once(':')
            .map(|(code, _)| code)
            .filter(|s| s.len() <= 64 && s.bytes().all(|b| b.is_ascii_uppercase() || b == b'_'))
            .map(str::to_owned);
        true
    });
}

fn diagnosis(code: Option<i32>, tail: &str) -> Option<&'static str> {
    let text = tail.to_ascii_lowercase();
    match code {
        Some(0) => None,
        None => Some("monitor"),
        Some(n)
            if n as u32 == 0xc0000017
                || text.contains("out of memory")
                || text.contains("bad_alloc") =>
        {
            Some("memory")
        }
        Some(n)
            if n as u32 == 0xc0000135
                || text.contains("library not loaded")
                || text.contains("dll was not found") =>
        {
            Some("dependency")
        }
        _ => Some("unknown"),
    }
}

/// 只结算本次启动创建的子进程。无退出码表示等待失败。
pub(crate) fn finish(id: u64, code: Option<i32>, tail: &str) {
    change(id, |t, _| {
        if t.stage != Running {
            return false;
        }
        t.exit_code = code;
        t.diagnosis = diagnosis(code, tail);
        t.stage = if code == Some(0) { Completed } else { Failed };
        true
    });
}

/// 宿主退出时唤醒等待者，不终止游戏。
pub(crate) fn stop() {
    let mut state = STATE.lock().unwrap_or_else(|e| e.into_inner());
    state.stopped = true;
    for t in &mut state.tasks {
        if t.stage.cancellable() {
            t.stage = Cancelled
        }
    }
    WAKE.notify_all();
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn queue_confirm_cancel_and_exit() {
        let path = PathBuf::from("private-directory/test-game");
        let id = acquire("one".into(), path.clone()).unwrap().unwrap();
        assert!(acquire("alias".into(), path).is_err());
        let next = std::thread::spawn(|| acquire("two".into(), "two".into()).unwrap());
        let warning = std::thread::spawn(move || {
            confirm(
                id,
                &LaunchHealth {
                    unchecked: false,
                    incompatible: 0,
                    unavailable: vec!["private-directory/mod".into()],
                },
            )
        });
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        let revision = loop {
            let state = snapshot();
            if state.tasks.len() == 2 && state.tasks[0].warning.is_some() {
                assert!(!serde_json::to_string(&state)
                    .unwrap()
                    .contains("private-directory"));
                break state.tasks[0].warning.as_ref().unwrap().revision;
            }
            assert!(std::time::Instant::now() < deadline);
            std::thread::sleep(std::time::Duration::from_millis(5));
        };
        assert!(!decide(id, true, revision + 1));
        assert!(decide(id, true, revision));
        assert!(warning.join().unwrap());
        assert!(!decide(id, false, revision));
        assert!(advance(id, Optimizing));
        assert!(cancel(id) && cancel(id));
        assert!(!advance(id, Starting));
        let id = next.join().unwrap().unwrap();
        assert!(advance(id, ApplyingMods));
        assert!(!cancel(id));
        assert!(advance(id, Starting) && advance(id, Running));
        finish(id, Some(3), "OUT OF MEMORY");
        finish(id, Some(0), "");
        let state = snapshot();
        let task = state.tasks.last().unwrap();
        assert_eq!(task.diagnosis, Some("memory"));
        assert_eq!(task.exit_code, Some(3));
    }
    #[test]
    fn diagnoses_only_failures() {
        assert_eq!(diagnosis(Some(0), "out of memory"), None);
        assert_eq!(diagnosis(None, ""), Some("monitor"));
        assert_eq!(
            diagnosis(Some(0xc0000135u32 as i32), ""),
            Some("dependency")
        );
        assert_eq!(diagnosis(Some(42), ""), Some("unknown"));
    }
    #[test]
    fn history_preserves_active() {
        let mut state = Snapshot::default();
        state.enqueue("active".into(), "active".into()).unwrap();
        state.commit();
        for i in 0..35 {
            let id = state.enqueue(i.to_string(), i.to_string().into()).unwrap();
            state.commit();
            state.change(id, |t, _| {
                t.stage = Completed;
                true
            });
            state.commit();
        }
        assert_eq!(state.tasks.len(), 31);
        assert_eq!(state.tasks[0].name, "active");
    }
}
