//! Tauri 宿主装配：Builder、插件、托管状态、command 注册表与事件桥接。
//!
//! `generate_handler!` 是 command 名的唯一登记点，新增 command 时同步
//! `docs/development.md`「契约」与前端 `src/api/`。
//! 总线句柄在 `setup` 阶段绑定，领域服务随后可经 `bus::publish` 推事件给前端。

use tauri::Manager;

mod bus;
mod commands;
mod domain;
mod logging;
mod models;
mod plugins;
mod second_instance;
mod startup;
mod tray;

/// 启动 Tauri 应用；`main.rs` 只做这一件事。
///
/// 用 `build` + `run` 而非 `run` 直连：macOS 的文件打开经 `RunEvent::Opened`
/// 送入，需要在事件循环里接一手（见 `second_instance::on_run_event`）。
pub fn run() {
    #[cfg(windows)]
    if std::env::args_os()
        .skip(1)
        .eq([std::ffi::OsString::from(domain::memory::HELPER_ARGUMENT)])
    {
        std::process::exit(domain::memory::helper_exit_code());
    }

    // 工作进程必须早于单实例插件和日志初始化，否则请求会被转交给主窗口。
    #[cfg(all(feature = "accounts", target_os = "windows"))]
    if domain::account::steam_worker::run_if_requested() {
        return;
    }
    crate::logging::init();

    let app = tauri::Builder::default()
        // 单实例必须是**第一个**注册的插件：插件按注册顺序执行，第二次启动要在其余
        // 初始化跑起来之前就被截住并转交 argv，否则会先建库状态、写日志、再退出。
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            second_instance::claim_argv(app, &argv);
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(second_instance::PendingPluginPath::default())
        .invoke_handler(tauri::generate_handler![
            tray::window_tray_setup,
            tray::window_show_for_close,
            tray::window_finish_close,
            startup::startup_preview,
            startup::startup_begin,
            startup::startup_stage,
            startup::startup_ready,
            commands::diagnostics::diagnostics_run,
            commands::diagnostics::diagnostics_snapshot,
            commands::diagnostics::diagnostics_open,
            commands::diagnostics::diagnostics_export,
            commands::diagnostics::diagnostics_reset,
            commands::app::list_instances,
            commands::app::save_instance,
            commands::app::select_instance,
            commands::app::remove_instance,
            commands::app::list_apps,
            commands::app::game_sessions,
            commands::app::runtime_snapshot,
            commands::app::steam_running,
            commands::app::running_apps,
            commands::app::save_app,
            commands::app::remove_app,
            commands::app::scan_games,
            commands::app::launch_task_start,
            commands::app::launch_task_cancel,
            commands::app::launch_task_decide,
            commands::app::launch_tasks,
            commands::app::launch_health,
            commands::app::optimize_memory,
            commands::app::launch_app,
            commands::app::app_version,
            commands::app::game_preferences,
            commands::saves::game_saves,
            commands::saves::game_saves_batch,
            commands::saves::game_resume_target,
            commands::media::paradox_agreement,
            commands::media::project_open,
            commands::mods::mods_adapters,
            commands::mods::mods_watch,
            commands::mods::mods_state,
            commands::mods::mods_active,
            commands::mods::mods_apply,
            commands::mods::mods_reorder,
            commands::mods::mods_toggle,
            commands::mods::mods_subscriptions,
            commands::workshop::mods_workshop_plan,
            commands::workshop::mods_workshop_enqueue,
            commands::workshop::mods_workshop_tasks,
            commands::workshop::mods_workshop_cancel,
            commands::mods::mods_subscribe,
            commands::mods::mods_analyze,
            commands::mods::mods_cancel_analysis,
            commands::mods::modpack_check,
            commands::mods::modpack_track_missing,
            commands::mods::game_options,
            commands::mods::mods_task_add,
            commands::mods::mods_task_retry,
            commands::mods::mods_tasks,
            commands::mods::mods_task_install,
            commands::mods::mods_task_forget,
            commands::mods::modpack_history,
            commands::mods::modpack_lock,
            commands::mods::modpack_rollback_preview,
            commands::mods::modpack_rollback,
            commands::mods::modpack_save,
            commands::mods::modpack_delete,
            commands::mods::mods_import,
            commands::mods::mods_paths,
            commands::mods::collections,
            commands::mods::modpack_import,
            commands::mods::modpack_preview,
            commands::mods::modpack_update,
            commands::mods::modpack_export,
            commands::mods::mods_workshop_preview,
            commands::mods::mods_workshop_search,
            commands::mods::mods_workshop_lookup,
            commands::mods::mods_open_page,
            commands::mods::mods_open_folder,
            commands::mods::mods_remove,
            commands::appearance::config_path,
            commands::appearance::open_config_folder,
            commands::appearance::get_appearance,
            commands::appearance::save_appearance,
            commands::appearance::set_game_config_shared,
            commands::appearance::window_radius_preview,
            commands::appearance::toggle_theme,
            commands::appearance::set_locale,
            commands::appearance::set_selected_game,
            commands::appearance::record_launch,
            commands::media::artwork_get,
            commands::media::steam_news,
            commands::media::steam_news_open,
            commands::media::cover_get,
            commands::media::avatar_resolve,
            commands::media::image_read,
            commands::dialogs::dialog_pick_executable,
            commands::dialogs::dialog_pick_folder,
            commands::dialogs::dialog_pick_image,
            commands::dialogs::dialog_pick_wallpaper,
            commands::dialogs::dialog_pick_plugin,
            commands::modules::modules_list,
            commands::account::account_invoke,
            commands::downloader::downloader_invoke,
            commands::logs::log_read,
            commands::logs::log_list,
            commands::logs::log_inventory,
            commands::logs::log_export,
            commands::logs::log_delete,
            commands::logs::log_open_folder,
            commands::plugins::plugin_install_prepare,
            commands::plugins::plugin_install_confirm,
            commands::plugins::plugin_install_reject,
            commands::plugins::plugin_list,
            commands::plugins::plugin_set_enabled,
            commands::plugins::plugin_uninstall,
            commands::plugins::plugin_invoke,
            commands::plugins::plugin_take_pending_path,
            commands::plugins::plugin_take_complete,
        ])
        .setup(|app| {
            startup::prepare(app.handle());
            tray::track_games(app.handle().clone());
            // 冷启动的双击路径：本进程就是第一个实例，argv 由自己消费。
            // 放在 setup 里而非 main 之前：队列状态要先 manage 好。
            second_instance::seed_from_env(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            domain::window_placement::track(window, event);
            #[cfg(windows)]
            domain::window_effects::resize_frame(window, event);
            #[cfg(windows)]
            domain::window_effects::update_memory_target(window, event);
        })
        .on_page_load(|window, _payload| {
            if window.label() == "main" {
                domain::mods::watch::clear();
            }
            // 首次加载时服务尚未就绪，首屏由前端主动读取；刷新时继续推送快照。
            if startup::is_ready(window.app_handle()) {
                bus::bridge::push_initial_state(window);
            }
        })
        .build(tauri::generate_context!())
        .expect("Tauri 应用启动失败");

    app.run(|handle, event| {
        second_instance::on_run_event(handle, &event);
        if let tauri::RunEvent::Ready = event {
            startup::start(handle);
        }
        if let tauri::RunEvent::Exit = event {
            domain::mods::watch::clear();
            domain::launch_tasks::stop();
            domain::runtime::stop();
            domain::window_placement::save(handle);
            domain::sessions::checkpoint();
            crate::logging::flush();
        }
    });
}
