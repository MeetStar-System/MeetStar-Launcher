//! MeetStar Launcher — Tauri 2 宿主。
//!
//! 平台范围：本阶段仅 Windows 与 macOS（见 README「架构」）。
//! 命令层见 `commands.rs`，业务模块与 WPF 版服务一一对应：
//! `config.rs` ↔ ConfigService、`library.rs` ↔ GameLibrary、
//! `launcher.rs` ↔ AppLauncherService、`detection.rs` ↔ ParadoxDetectionService、
//! `steam.rs` ↔ SteamLibrary、`covers.rs` ↔ CoverService、
//! `artwork.rs` ↔ SteamArtworkService、`avatar.rs` ↔ AvatarService、
//! `dialogs.rs` ↔ DialogService。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod artwork;
mod avatar;
mod commands;
mod config;
mod covers;
mod detection;
mod dialogs;
mod launcher;
mod library;
mod models;
mod steam;

use library::SharedLibrary;
use tauri::{Emitter, Manager};

fn main() {
    let library: SharedLibrary = library::init_library();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(library)
        .invoke_handler(tauri::generate_handler![
            commands::list_apps,
            commands::save_app,
            commands::remove_app,
            commands::scan_games,
            commands::launch_app,
            commands::app_version,
            commands::config_path,
            commands::open_config_folder,
            commands::get_appearance,
            commands::save_appearance,
            commands::toggle_theme,
            commands::set_locale,
            commands::set_selected_game,
            commands::record_launch,
            commands::artwork_get,
            commands::cover_get,
            commands::avatar_resolve,
            commands::image_read,
            commands::dialog_pick_executable,
            commands::dialog_pick_folder,
            commands::dialog_pick_image,
            commands::dialog_pick_wallpaper,
            commands::modules_list,
            commands::account_invoke,
        ])
        .on_page_load(|window, _payload| {
            // 初始状态推送（对应 WPF 版 Program.cs 的 PushInitialState）：
            // 页面加载后推一次库整表 + 外观设置，首帧不闪；页面就绪后仍会主动拉
            //（list_apps / get_appearance），这里的推送只是提前量。
            push_initial_state(&window);
        })
        .run(tauri::generate_context!())
        .expect("Tauri 应用启动失败");
}

fn push_initial_state(window: &tauri::Webview) {
    let state = window.state::<SharedLibrary>();

    let (items, appearance) = {
        let lib = state.lock().expect("库状态锁被毒化");
        (lib.items.clone(), lib.appearance.clone())
    };
    let _ = window.emit("apps.changed", &items);
    let _ = window.emit("appearance.changed", &appearance);
}
