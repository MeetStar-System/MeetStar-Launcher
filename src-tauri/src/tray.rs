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

/// 仅主窗口可以请求隐藏或退出。隐藏失败时保留窗口供用户重试。
#[tauri::command]
pub fn window_finish_close(window: tauri::WebviewWindow, hide: bool) -> Result<(), String> {
    let app = window.app_handle();
    if window.label() != "main" {
        return Err("非主窗口".into());
    }
    if !hide {
        app.exit(0);
        return Ok(());
    }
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
