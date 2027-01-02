//! 主 WebView 先绘制启动页，再开放依赖游戏库的命令。
//! WebView2 在工作线程发起创建，避免主线程同步等待窗口消息。

use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

/// 主 WebView 的配置标签，同时用于窗口外观与启动命令校验。
pub const MAIN_LABEL: &str = "main";
const BRAND_NAME: &str = "MeetStar Launcher";
const STARTUP_TIMEOUT: Duration = Duration::from_secs(30);

/// 页面通过事件和快照读取的启动阶段。
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Starting,
    Library,
    Plugins,
    Interface,
    Waiting,
    Ready,
    Failed,
}

struct Startup {
    phase: Mutex<Phase>,
    preview_at: OnceLock<Instant>,
    shown_at: OnceLock<Instant>,
    minimum_duration: Duration,
}

fn splash_duration(mut args: impl Iterator<Item = String>) -> Duration {
    while let Some(arg) = args.next() {
        if arg == "--" {
            break;
        }
        let value = if arg == "--splash-duration-ms" {
            args.next()
        } else if let Some(value) = arg.strip_prefix("--splash-duration-ms=") {
            Some(value.to_owned())
        } else {
            continue;
        };
        if let Some(ms) = value.and_then(|v| v.parse::<u32>().ok()) {
            return Duration::from_millis(ms.into());
        }
        crate::logging::warn("startup", "启动页展示时间无效，使用默认时间");
        break;
    }
    Duration::from_millis(500)
}

impl Phase {
    fn loading(self) -> bool {
        matches!(
            self,
            Self::Starting | Self::Library | Self::Plugins | Self::Interface
        )
    }
}

/// 在创建主窗口前登记启动状态，首屏展示计时从网页可见时开始。
pub fn prepare(app: &AppHandle) {
    app.manage(Startup {
        phase: Mutex::new(Phase::Starting),
        preview_at: OnceLock::new(),
        shown_at: OnceLock::new(),
        minimum_duration: splash_duration(std::env::args().skip(1)),
    });
    crate::domain::window_placement::prepare(app);
}

/// 主线程继续处理 WebView2 创建消息，超时或创建失败由系统对话框提示退出。
pub fn start(app: &AppHandle) {
    let timeout_app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(STARTUP_TIMEOUT);
        if timeout_app.state::<Startup>().preview_at.get().is_none() {
            report_failure(&timeout_app, "主 WebView 在等待期限内未确认首屏就绪");
        }
    });
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(config) = app
            .config()
            .app
            .windows
            .iter()
            .find(|window| window.label == MAIN_LABEL)
        else {
            report_failure(&app, "缺少主窗口配置");
            return;
        };
        let window = match WebviewWindowBuilder::from_config(&app, config)
            .and_then(|builder| builder.build())
        {
            Ok(window) => window,
            Err(error) => {
                report_failure(&app, &format!("创建主 WebView 失败：{error}"));
                return;
            }
        };
        // 窗口创建后、显示前恢复上次摆放；失败只记日志，保留默认摆放。
        let host_window = window.as_ref().window();
        crate::domain::window_placement::restore(&host_window);
    });
}

/// 文件关联只在首屏可交互后拉起主窗口。
pub fn is_ready<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.try_state::<Startup>()
        .is_some_and(|startup| *startup.phase.lock().expect("启动状态锁被毒化") == Phase::Ready)
}

/// 补读当前阶段，供网页刷新或错过事件时恢复。
#[tauri::command]
pub fn startup_stage(app: AppHandle) -> Phase {
    *app.state::<Startup>()
        .phase
        .lock()
        .expect("启动状态锁被毒化")
}

fn advance(window: &WebviewWindow, from: Phase, to: Phase) -> bool {
    let startup = window.state::<Startup>();
    {
        let mut phase = startup.phase.lock().expect("启动状态锁被毒化");
        if *phase != from {
            return false;
        }
        *phase = to;
    }
    if let Err(error) = window.emit("startup-stage", to) {
        crate::logging::warn("startup", &format!("发送加载阶段失败：{error}"));
    }
    true
}

/// 首次使用只显示主窗口，等待使用说明确认期间不访问游戏库或启动服务。
/// 窗口显示失败时交由启动错误对话框退出。
#[tauri::command]
pub async fn startup_preview(window: WebviewWindow) {
    if window.label() != MAIN_LABEL || startup_stage(window.app_handle().clone()) != Phase::Starting
    {
        return;
    }
    if let Err(error) = window.show() {
        fail(window.app_handle(), &format!("显示主窗口失败：{error}"));
        return;
    }
    let startup = window.state::<Startup>();
    let shown = startup.preview_at.get_or_init(Instant::now);
    let remaining = startup.minimum_duration.saturating_sub(shown.elapsed());
    if !remaining.is_zero() {
        let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(remaining)).await;
    }
}

/// 网页已绘制启动页。重复调用只读阶段，避免刷新时重复注册服务。
#[tauri::command]
pub fn startup_begin(window: WebviewWindow) -> Phase {
    let app = window.app_handle().clone();
    if window.label() == MAIN_LABEL && advance(&window, Phase::Starting, Phase::Library) {
        let appearance = crate::domain::config::load_appearance();
        if let Err(error) = crate::domain::window_effects::apply_frame(&app, &appearance, true) {
            crate::logging::warn("appearance", &error);
        }
        crate::domain::window_effects::apply(&app, &appearance);
        if let Err(error) = window.show() {
            fail(&app, &format!("显示主窗口失败：{error}"));
            return Phase::Failed;
        }
        let _ = window.set_focus();
        let startup = app.state::<Startup>();
        let shown = startup.preview_at.get().copied();
        let _ = startup.shown_at.set(shown.unwrap_or_else(Instant::now));
        // 阅读说明不计入超时，同意后为服务初始化重新计时。
        if shown.is_some() {
            let timeout_app = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(STARTUP_TIMEOUT);
                report_failure(&timeout_app, "主 WebView 在等待期限内未确认首屏就绪");
            });
        }
        tauri::async_runtime::spawn_blocking(move || {
            let app = window.app_handle();
            app.manage(crate::domain::library::init_library());
            if !advance(&window, Phase::Library, Phase::Plugins) {
                return;
            }
            crate::bus::bridge::attach(app);
            downloader_bridge::attach(app);
            crate::commands::mods::attach_download_install(app);
            crate::plugins::subscription::refresh();
            advance(&window, Phase::Plugins, Phase::Interface);
        });
    }
    startup_stage(app)
}

/// 首屏已提交。最短展示时间只等待剩余部分，等待期间主窗口可关闭。
#[tauri::command]
pub fn startup_ready(window: WebviewWindow) {
    if window.label() != MAIN_LABEL || !advance(&window, Phase::Interface, Phase::Waiting) {
        return;
    }
    let startup = window.state::<Startup>();
    let remaining = startup.minimum_duration.saturating_sub(
        startup
            .shown_at
            .get()
            .map(Instant::elapsed)
            .unwrap_or_default(),
    );
    let finish = move || {
        if advance(&window, Phase::Waiting, Phase::Ready) {
            if let Err(error) = window.emit("startup-mainShown", ()) {
                crate::logging::warn("startup", &format!("发送主窗口交接事件失败：{error}"));
            }
        }
    };
    if remaining.is_zero() {
        finish();
    } else {
        std::thread::spawn(move || {
            std::thread::sleep(remaining);
            finish();
        });
    }
}

fn report_failure(app: &AppHandle, reason: &str) {
    let callback_app = app.clone();
    let reason = reason.to_owned();
    let _ = app.run_on_main_thread(move || {
        if startup_stage(callback_app.clone()).loading() {
            fail(&callback_app, &reason);
        }
    });
}

/// 记录启动错误并用系统对话框告知用户。关闭对话框后以失败状态退出。
fn fail(app: &AppHandle, reason: &str) {
    let startup = app.state::<Startup>();
    {
        let mut phase = startup.phase.lock().expect("启动状态锁被毒化");
        if !phase.loading() {
            return;
        }
        *phase = Phase::Failed;
    }
    crate::logging::error("startup", reason);
    let message = if crate::domain::config::load_appearance().locale != "en-US" {
        "启动失败。请关闭程序后重试，详情见运行日志。"
    } else {
        "Startup failed. Close the app and try again. See the log for details."
    };
    let mut dialog = app
        .dialog()
        .message(message)
        .title(BRAND_NAME)
        .kind(MessageDialogKind::Error);
    if let Some(main) = app.get_window(MAIN_LABEL) {
        dialog = dialog.parent(&main);
    }
    let app = app.clone();
    dialog.show(move |_| app.exit(1));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn duration_accepts_both_forms_and_ignores_unrelated_args() {
        let parse = |args: &str| splash_duration(args.split_whitespace().map(str::to_owned));
        assert_eq!(
            parse("test.mslplugin --splash-duration-ms 3000"),
            Duration::from_secs(3)
        );
        assert_eq!(parse("--splash-duration-ms=45000"), Duration::from_secs(45));
        assert_eq!(parse("--splash-duration-ms=0"), Duration::ZERO);
        for args in [
            "",
            "--splash-duration-ms",
            "--splash-duration-ms -1",
            "--splash-duration-ms=abc",
            "-- --splash-duration-ms 1",
        ] {
            assert_eq!(parse(args), Duration::from_millis(500));
        }
    }

    #[test]
    fn timeout_only_applies_before_first_render() {
        for phase in [
            Phase::Starting,
            Phase::Library,
            Phase::Plugins,
            Phase::Interface,
        ] {
            assert!(phase.loading());
        }
        for phase in [Phase::Waiting, Phase::Ready, Phase::Failed] {
            assert!(!phase.loading());
        }
    }
}
