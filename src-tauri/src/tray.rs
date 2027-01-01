//! 主窗口托盘与退出入口。隐藏前检查恢复入口，避免留下不可见的后台进程。
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle, Manager,
};

/// 主窗口交接后创建托盘，切换语言时仅替换菜单。失败时前端禁用隐藏。
#[tauri::command]
pub fn window_tray_setup(
    app: AppHandle,
    show_label: String,
    exit_label: String,
) -> Result<(), String> {
    setup(&app, &show_label, &exit_label).map_err(|e| e.to_string())
}

fn setup(app: &AppHandle, show_label: &str, exit_label: &str) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "msl-show", show_label, true, None::<&str>)?;
    let exit = MenuItem::with_id(app, "msl-exit", exit_label, true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &exit])?;
    if let Some(tray) = app.tray_by_id("main") {
        return tray.set_menu(Some(menu));
    }
    let builder = TrayIconBuilder::with_id("main")
        .menu(&menu)
        .tooltip("MSL")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "msl-show" => crate::second_instance::focus_main_window(app),
            "msl-exit" => app.exit(0),
            _ => {}
        });
    #[cfg(windows)]
    let builder = builder
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                crate::second_instance::focus_main_window(tray.app_handle());
            }
        });
    let icon = app
        .default_window_icon()
        .ok_or_else(|| std::io::Error::other("缺少托盘图标"))?;
    builder.icon(icon.clone()).build(app)?;
    Ok(())
}

/// 询问关闭方式前恢复主窗口和网页。激活失败由恢复入口记录，前端仍显示弹窗。
#[tauri::command]
pub fn window_show_for_close(window: tauri::WebviewWindow) {
    if window.label() == "main" {
        crate::second_instance::focus_main_window(window.app_handle());
    }
}

/// 仅主窗口可以请求隐藏或退出。隐藏失败时保留窗口供用户重试。
#[tauri::command]
pub fn window_finish_close(window: tauri::WebviewWindow, hide: bool) -> Result<(), String> {
    let app = window.app_handle();
    if window.label() != "main" {
        return Err("非主窗口".into());
    }
    clear_auto_hide();
    if !hide {
        app.exit(0);
        return Ok(());
    }
    hide_window(&window)
}

fn hide_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    let app = window.app_handle();
    if app.tray_by_id("main").is_none() {
        return Err("托盘不可用".into());
    }
    // 单隐藏顶层窗口时 WebView2 仍可能报告页面可见，页面轮询会继续运行。
    window.as_ref().hide().map_err(|e| e.to_string())?;
    if let Err(error) = window.hide() {
        if let Err(restore) = window.as_ref().show() {
            crate::logging::warn("tray", &restore.to_string());
        }
        return Err(error.to_string());
    }
    #[cfg(windows)]
    crate::domain::window_effects::set_memory_target(&window, true);
    Ok(())
}

static AUTO_HIDDEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// 手动恢复后不再抢回焦点。
pub(crate) fn clear_auto_hide() {
    AUTO_HIDDEN.store(false, std::sync::atomic::Ordering::Release);
}

/// 窗口变化在主线程串行执行。只恢复由本次游戏启动隐藏的窗口。
pub(crate) fn track_games(app: AppHandle) {
    use crate::domain::{library::SharedLibrary, sessions};
    sessions::install(Box::new(move |hide| {
        let handle = app.clone();
        if let Err(e) = app.run_on_main_thread(move || {
            if sessions::running() != hide {
                return;
            }
            if !hide {
                if AUTO_HIDDEN.swap(false, std::sync::atomic::Ordering::AcqRel) {
                    crate::second_instance::focus_main_window(&handle);
                }
                return;
            }
            let Some(window) = handle.get_webview_window("main") else {
                return;
            };
            if !window.is_visible().unwrap_or(false) || window.is_minimized().unwrap_or(true) {
                return;
            }
            if !handle
                .state::<SharedLibrary>()
                .try_lock()
                .is_ok_and(|lib| lib.appearance.hide_on_launch)
            {
                return;
            }
            match hide_window(&window) {
                Ok(()) => AUTO_HIDDEN.store(true, std::sync::atomic::Ordering::Release),
                Err(e) => crate::logging::warn("tray", &e),
            }
        }) {
            crate::logging::warn("tray", &e.to_string());
        }
    }));
}
