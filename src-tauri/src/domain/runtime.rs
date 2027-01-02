//! 运行快照与 Steam 提醒。Windows 和 macOS 共用宿主进程检测与游戏登记表。
//! 库变更事件可能在库锁内发布，订阅者只唤醒后台线程，禁止同步读库。

use super::{launcher, library::SharedLibrary};
use crate::bus::{
    self,
    event::{Event, EventSource, Topic, APPS_CHANGED, RUNTIME_CHANGED},
    subscriber::Subscriber,
};
use serde::Serialize;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{sync_channel, Receiver, RecvTimeoutError, SyncSender},
        Arc, LazyLock, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

#[derive(Clone, Copy, Default, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum Steam {
    #[default]
    Unknown,
    Running,
    Stopped,
}

#[derive(Clone, Debug, Serialize)]
struct Notice {
    id: u64,
    kind: &'static str,
    tone: &'static str,
}

/// 版本在单个宿主进程内递增，前端按版本合并事件与补读结果。
#[derive(Clone, Default, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    revision: u64,
    steam: Steam,
    running_apps: Vec<String>,
    external_games: Vec<String>,
    notice: Option<Notice>,
}

#[derive(Default)]
struct Monitor {
    current: Snapshot,
    confirmed: Option<bool>,
    pending_stop: bool,
}

impl Monitor {
    fn observe(&mut self, running: Option<bool>) {
        // 已运行时过滤客户端重启的短暂空档。读取失败打断连续计数。
        if running == Some(false) && self.confirmed == Some(true) && !self.pending_stop {
            self.pending_stop = true;
            return;
        }
        self.pending_stop = false;
        let next = match running {
            Some(true) => Steam::Running,
            Some(false) => Steam::Stopped,
            None => Steam::Unknown,
        };
        if self.current.steam == next {
            return;
        }
        self.current.steam = next;
        self.current.revision += 1;
        if let Some(value) = running {
            if self.confirmed != Some(value) {
                self.current.notice = (!value).then_some(Notice {
                    id: self.current.revision,
                    kind: "offline",
                    tone: "warning",
                });
            }
            self.confirmed = Some(value);
        }
    }

    fn games(&mut self, names: Vec<String>) {
        if self.current.running_apps != names {
            self.current.running_apps = names;
            self.current.revision += 1;
        }
    }
}

static LATEST: LazyLock<Mutex<Snapshot>> = LazyLock::new(Default::default);
static WAKE: Mutex<Option<SyncSender<()>>> = Mutex::new(None);
static EXIT: AtomicBool = AtomicBool::new(false);

struct LibraryChanges;
impl Subscriber for LibraryChanges {
    fn id(&self) -> &str {
        "runtime.library"
    }
    fn topics(&self) -> &[Topic] {
        &[APPS_CHANGED]
    }
    fn on_event(&self, event: &Event) {
        if event.source == EventSource::Host {
            games_changed();
        }
    }
}

/// 合并尚未处理的刷新请求。监测启动前的变化由首次读取覆盖。
pub(crate) fn games_changed() {
    if let Some(sender) = WAKE.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        let _ = sender.try_send(());
    }
}

/// 宿主退出时立即唤醒等待线程，窗口隐藏仍继续监测。
pub(crate) fn stop() {
    EXIT.store(true, Ordering::Release);
    games_changed();
}

/// 首次读取启动唯一监测任务。创建线程失败时保留重试能力。
pub(crate) fn snapshot(app: AppHandle) -> Result<Snapshot, String> {
    let mut wake = WAKE.lock().unwrap_or_else(|e| e.into_inner());
    if wake.is_none() {
        let (sender, receiver) = sync_channel(1);
        std::thread::Builder::new()
            .name("runtime".into())
            .spawn(move || monitor(app, receiver))
            .map_err(|e| e.to_string())?;
        bus::subscribe(Arc::new(LibraryChanges));
        // 补齐线程首次读取和订阅登记之间的库变动。
        let _ = sender.try_send(());
        *wake = Some(sender);
    }
    Ok(LATEST.lock().unwrap_or_else(|e| e.into_inner()).clone())
}

/// 客户端进程存在时返回 true，系统枚举错误交给调用方处理。
pub(crate) fn steam_running() -> Result<bool, String> {
    #[cfg(windows)]
    let process = "steam";
    #[cfg(target_os = "macos")]
    let process = "steam_osx";
    launcher::process_exists(process)
}

fn monitor(app: AppHandle, receiver: Receiver<()>) {
    let mut state = Monitor::default();
    let mut deadline = Instant::now();
    let mut refresh = true;
    let mut processes = super::processes::Processes::default();
    let mut probe_failed = false;
    let mut failed = false;
    while !EXIT.load(Ordering::Acquire) {
        let previous = state.current.revision;
        if refresh || Instant::now() >= deadline {
            let library = app.state::<SharedLibrary>();
            let items = library
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .items
                .clone();
            let paths: Vec<_> = items
                .iter()
                .map(|item| launcher::process_path(std::path::Path::new(&item.executable_path)))
                .collect();
            let probe = processes.refresh(&paths.iter().cloned().collect());
            if let Err(e) = &probe {
                if !probe_failed {
                    crate::logging::warn("runtime", &format!("游戏进程读取失败: {e}"));
                }
            }
            probe_failed = probe.is_err();
            let owned = launcher::owned();
            let external = processes.external(&owned);
            let mut names = Vec::new();
            let mut outside = Vec::new();
            for (item, path) in items.iter().zip(&paths) {
                if external.contains(path) {
                    outside.push(item.name.clone())
                }
                if external.contains(path) || owned.contains_key(path) {
                    names.push(item.name.clone())
                }
            }
            if outside != state.current.external_games {
                state.current.external_games = outside;
                state.current.revision += 1;
            }
            state.games(names);
        }
        if Instant::now() >= deadline {
            let result = steam_running();
            if let Err(error) = &result {
                if !failed {
                    crate::logging::warn("runtime", &format!("Steam 进程检测失败：{error}"));
                }
            }
            failed = result.is_err();
            state.observe(result.ok());
            deadline = Instant::now() + Duration::from_secs(2);
        }
        if previous != state.current.revision && !EXIT.load(Ordering::Acquire) {
            *LATEST.lock().unwrap_or_else(|e| e.into_inner()) = state.current.clone();
            bus::publish(Event::host(RUNTIME_CHANGED, &state.current));
        }
        refresh = match receiver.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(()) => true,
            Err(RecvTimeoutError::Timeout) => false,
            Err(RecvTimeoutError::Disconnected) => break,
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offline_notice_survives_unknown_and_game_changes_without_replay() {
        let mut state = Monitor::default();
        state.observe(None);
        assert_eq!(state.current.revision, 0);
        state.observe(Some(false));
        state.observe(Some(false));
        assert_eq!(state.current.revision, 1);
        state.observe(None);
        state.observe(Some(false));
        state.games(vec!["game".into(), "alias".into()]);
        state.games(vec!["game".into(), "alias".into()]);
        let payload = serde_json::to_value(&state.current).unwrap();
        assert_eq!(payload["notice"]["id"], 1);
        assert_eq!(payload["runningApps"][1], "alias");
        assert_eq!(payload["revision"], 4);
        state.games(vec![]);
        assert!(state.current.running_apps.is_empty());
        state.observe(Some(true));
        assert!(state.current.notice.is_none());
    }

    #[test]
    fn restart_and_failed_probes_do_not_confirm_exit() {
        let mut state = Monitor::default();
        state.observe(Some(true));
        state.observe(Some(false));
        state.observe(Some(true));
        assert_eq!(state.current.revision, 1);
        state.observe(Some(false));
        state.observe(None);
        state.observe(Some(false));
        assert!(state.current.notice.is_none());
        state.observe(Some(false));
        assert_eq!(state.current.steam, Steam::Stopped);
        assert!(state.current.notice.is_some());
    }
}
