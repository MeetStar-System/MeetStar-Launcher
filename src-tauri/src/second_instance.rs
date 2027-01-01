//! 单实例接管与「外部打开 `.mslplugin`」的路径队列。
//!
//! 两个平台拿到路径的方式不同，入口都在本模块：
//! - Windows：双击关联文件时进程带 argv 启动。已有实例时由
//!   `tauri-plugin-single-instance` 用 `WM_COPYDATA` 把新进程的 argv 转交给它，
//!   本模块在回调里筛出插件包路径；没有实例时新进程自己启动，由 [`seed_from_env`]
//!   从自身 argv 取路径。
//! - macOS：`RunEvent::Opened` 携带 `file://` URL，由 [`on_run_event`] 转成路径。
//!   该事件变体在 tauri 的 `cfg(any(target_os = "macos", ...))` 下才存在，
//!   因此 `on_run_event` 在非 macOS 目标上是空实现。
//!
//! 队列语义是「取走全部 + 逐条回执」：`plugin_take_pending_path` 返回全部待处理项
//! 但不清空，前端处理完一条调 `plugin_take_complete` 回执，宿主核对一致才移除。
//! 取出即清空会在前端尚未就绪时丢路径，只推事件不清理会重复安装同一个包。

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, Runtime};

/// 插件包扩展名（与 `tauri.conf.json` 的 `fileAssociations` 一致）。
const PACKAGE_EXTENSION: &str = "mslplugin";

/// 收到待安装路径时推给前端的事件名；载荷 `{ paths: string[] }`。
///
/// 名字用连字符而非点：Tauri 的 `emit` 只接受字母数字与 `-` `/` `:` `_`，
/// 带点的 `plugin.openRequested` 会被直接拒绝（`only alphanumeric, '-', '/', ':', '_' permitted`），
/// 与总线其它主题的 `plugin.installed` 命名风格不同是必然取舍——总线主题走
/// `bus/` 的 `Event` 包装、由 `emit_to_frontend` 转发，这里是直发，受 Tauri 校验。
pub const EVENT_OPEN_REQUESTED: &str = "plugin-open-requested";

/// 待处理插件包路径队列。
#[derive(Default)]
pub struct PendingPluginPath(Mutex<Vec<String>>);

impl PendingPluginPath {
    /// 入队；已存在的路径不重复加入，返回是否新增。
    fn push(&self, path: String) -> bool {
        let Ok(mut queue) = self.0.lock() else {
            return false;
        };
        if queue.iter().any(|item| item == &path) {
            return false;
        }
        queue.push(path);
        true
    }

    /// 取走全部待处理项（不清空）；前端逐条回执后才移除。
    fn take(&self) -> Vec<String> {
        match self.0.lock() {
            Ok(queue) => queue.clone(),
            Err(_) => Vec::new(),
        }
    }

    /// 回执：移除一条已处理路径；不在队列里返回 false。
    fn complete(&self, path: &str) -> bool {
        let Ok(mut queue) = self.0.lock() else {
            return false;
        };
        let before = queue.len();
        queue.retain(|item| item != path);
        queue.len() != before
    }
}

/// 路径是否为存在的 `.mslplugin` 文件。
///
/// argv 里可能混入任意参数，只有扩展名匹配且文件确实存在才入队；
/// 存在性检查在这里做，前端拿到的每条都必然是真实文件。
fn is_plugin_package(path: &Path) -> bool {
    let extension_matches = path
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.eq_ignore_ascii_case(PACKAGE_EXTENSION))
        .unwrap_or(false);
    extension_matches && path.is_file()
}

/// 把一批路径里符合条件的入队，并通知前端。
///
/// 返回入队条数，窗口激活由调用方决定。
pub fn claim_paths<R: Runtime, I>(app: &AppHandle<R>, paths: I) -> usize
where
    I: IntoIterator<Item = PathBuf>,
{
    let state = app.state::<PendingPluginPath>();
    let mut fresh: Vec<String> = Vec::new();
    for path in paths {
        if !is_plugin_package(&path) {
            continue;
        }
        let text = path.to_string_lossy().into_owned();
        if state.push(text.clone()) {
            fresh.push(text);
        }
    }
    if fresh.is_empty() {
        return 0;
    }
    if let Err(error) = app.emit(EVENT_OPEN_REQUESTED, serde_json::json!({ "paths": fresh })) {
        crate::logging::warn("single-instance", &format!("插件打开事件推送失败：{error}"));
    }
    fresh.len()
}

/// 第二个进程的 argv 转交入口（`single-instance` 回调）。
///
/// argv 首项是可执行文件自身路径，其余才是第二个进程的命令行参数；
/// 两者都过一遍扩展名筛选，不必按位置区分。
pub fn claim_argv<R: Runtime>(app: &AppHandle<R>, argv: &[String]) {
    request_activation(app);
    let count = claim_paths(app, argv.iter().map(PathBuf::from));
    if count > 0 {
        crate::logging::info("single-instance", &format!("接手 {count} 个插件包路径"));
    }
}

fn request_activation<R: Runtime>(app: &AppHandle<R>) {
    // WM_COPYDATA 回调必须尽快返回，连续启动时共用一个确认框。
    static PROMPT_OPEN: AtomicBool = AtomicBool::new(false);
    if PROMPT_OPEN.swap(true, Ordering::AcqRel) {
        return;
    }
    let handle = app.clone();
    crate::domain::dialogs::confirm_activation(app, move |accepted| {
        if accepted {
            focus_main_window(&handle);
        }
        PROMPT_OPEN.store(false, Ordering::Release);
    });
}

/// 本进程自身 argv 里的插件包路径（冷启动双击 `.mslplugin` 的路径）。
pub fn seed_from_env<R: Runtime>(app: &AppHandle<R>) {
    claim_paths(app, std::env::args().skip(1).map(PathBuf::from));
}

/// macOS 通过 Reopen 请求激活，Opened 负责文件关联。其他平台使用单实例插件回调。
pub fn on_run_event<R: Runtime>(app: &AppHandle<R>, event: &tauri::RunEvent) {
    #[cfg(target_os = "macos")]
    {
        if matches!(event, tauri::RunEvent::Reopen { .. }) {
            request_activation(app);
        }
        if let tauri::RunEvent::Opened { urls } = event {
            let paths = urls.iter().filter_map(|url| url.to_file_path().ok());
            if claim_paths(app, paths) > 0 {
                focus_main_window(app);
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, event);
    }
}

/// 启动期间仅排队，避免第二实例打断主窗口的网页加载流程。
pub(crate) fn focus_main_window<R: Runtime>(app: &AppHandle<R>) {
    if !crate::startup::is_ready(app) {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        let activate = || -> tauri::Result<()> {
            if window.is_minimized()? {
                window.unminimize()?;
            }
            window.as_ref().show()?;
            window.show()?;
            crate::tray::clear_auto_hide();
            #[cfg(windows)]
            crate::domain::window_effects::set_memory_target(&window, false);
            window.set_focus()
        };
        if let Err(error) = activate() {
            crate::logging::warn("single-instance", &format!("激活主窗口失败：{error}"));
        }
    }
}

/// 读取待处理队列快照；供 `plugin_take_pending_path` command 使用。
pub fn take_pending<R: Runtime>(app: &AppHandle<R>) -> Vec<String> {
    app.state::<PendingPluginPath>().take()
}

/// 回执一条已处理路径；供 `plugin_take_complete` command 使用。
pub fn complete_pending<R: Runtime>(app: &AppHandle<R>, path: &str) -> bool {
    app.state::<PendingPluginPath>().complete(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("msl-second-instance-{name}"));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn queue_take_keeps_items_until_ack() {
        let queue = PendingPluginPath::default();
        assert!(queue.push("a.mslplugin".into()));
        assert!(!queue.push("a.mslplugin".into()));
        assert_eq!(queue.take(), vec!["a.mslplugin".to_string()]);
        // 取走后仍在队列，回执才移除
        assert_eq!(queue.take().len(), 1);
        assert!(queue.complete("a.mslplugin"));
        assert!(queue.take().is_empty());
        assert!(!queue.complete("a.mslplugin"));
    }

    #[test]
    fn extension_and_existence_both_required() {
        let dir = temp_dir("ext");
        let package = dir.join("demo.mslplugin");
        fs::write(&package, b"zip").unwrap();
        let missing = dir.join("missing.mslplugin");
        let other = dir.join("demo.zip");
        fs::write(&other, b"zip").unwrap();

        assert!(is_plugin_package(&package));
        assert!(!is_plugin_package(&missing));
        assert!(!is_plugin_package(&other));

        // 扩展名比较不区分大小写：Windows 的文件关联不区分
        let upper = dir.join("DEMO.MSLPLUGIN");
        fs::write(&upper, b"zip").unwrap();
        assert!(is_plugin_package(&upper));
    }
}
