//! 外观设置与配置目录命令。
//!
//! 外观写入的唯一入口：逐字段过 `normalize` 守卫后落盘，再由 `bus/` 发布
//! `appearance.changed`。平台范围仅 Windows 与 macOS，`open_config_folder`
//! 在其他目标 `compile_error!`。

use crate::commands::{normalize, with_library, LibState};
use crate::domain::{config, window_effects};
use crate::models::AppearanceSettings;
use tauri::Manager;

/// 在库锁内初始化副本并切换来源。失败时界面沿用上次成功的开关值。
#[tauri::command]
pub async fn set_game_config_shared(app: tauri::AppHandle, shared: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let documents = app
            .path()
            .document_dir()
            .map_err(|e| format!("GAME_SETTINGS_IO: {e}"))?;
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| {
            crate::domain::mods::game_config::switch(lib, &documents, shared)
        })
    })
    .await
    .map_err(|e| format!("GAME_SETTINGS_IO: {e}"))?
}

/// 整份外观设置拉取（页面启动时初始化用）。
#[tauri::command]
pub fn get_appearance(state: LibState<'_>) -> Result<AppearanceSettings, String> {
    with_library(&state, |lib| Ok(lib.appearance.clone()))
}

/// 预览只修改主窗口轮廓，拖动结束后由 save_appearance 保存最终半径。
#[tauri::command]
pub fn window_radius_preview(
    window: tauri::Window,
    state: LibState<'_>,
    radius: i32,
) -> Result<(), String> {
    if window.label() != crate::startup::MAIN_LABEL || !(0..=32).contains(&radius) {
        return Err("无效的窗口圆角预览".into());
    }
    with_library(&state, |lib| {
        if lib.appearance.window_frame == "custom" {
            let mut preview = lib.appearance.clone();
            preview.window_radius = radius;
            window_effects::apply_frame(window.app_handle(), &preview, false)?;
        }
        Ok(())
    })
}

/// 整份外观设置保存：逐字段过归一化入口后落盘。
#[tauri::command]
pub fn save_appearance(
    app: tauri::AppHandle,
    state: LibState<'_>,
    settings: AppearanceSettings,
) -> Result<(), String> {
    with_library(&state, |lib| {
        let current = lib.appearance.clone();
        let mut next = settings;
        // 旧的外观请求可能晚于配置切换抵达，不能让它切回原来源。
        next.independent_game_config = current.independent_game_config;
        next.game_config_copies
            .clone_from(&current.game_config_copies);
        if next.mod_list_density != "compact" {
            next.mod_list_density = "standard".into();
        }
        next.theme = normalize::theme(&next.theme, &current.theme);
        next.material = normalize::material(&next.material, &current.material);
        next.surface = normalize::surface(&next.surface, &current.surface);
        next.accent = normalize::accent(Some(&next.accent));
        next.background_kind =
            normalize::background(&next.background_kind, &current.background_kind);
        next.background_opacity = normalize::clamp_i32(next.background_opacity, 0, 100);
        next.background_dim = normalize::clamp_i32(next.background_dim, 0, 80);
        next.background_blur = normalize::clamp_i32(next.background_blur, 0, 24);
        next.home_title = normalize::line(Some(&next.home_title), 36);
        next.home_tagline = normalize::line(Some(&next.home_tagline), 64);
        next.sidebar_width = normalize::clamp_i32(next.sidebar_width, 208, 380);
        next.log_retention_days =
            normalize::log_retention(next.log_retention_days, current.log_retention_days);
        next.log_level = normalize::log_level(&next.log_level, &current.log_level);

        // 前端壁纸也可存在 IndexedDB，路径与背景档位各自保存。
        next.wallpaper_path = next.wallpaper_path.trim().to_string();

        normalize::window(&mut next, &current.window_frame);
        let change_mode = current.window_frame != next.window_frame;
        let change_frame = change_mode || current.window_radius != next.window_radius;
        let save = || {
            if change_frame {
                window_effects::apply_frame(&app, &next, change_mode)?;
            }
            config::save_appearance(&next)
        };
        if let Err(error) = save() {
            if change_frame {
                if let Err(restore_error) = window_effects::apply_frame(&app, &current, change_mode)
                {
                    crate::logging::warn("appearance", &restore_error);
                }
            }
            return Err(error);
        }
        lib.appearance = next;
        if lib.appearance.log_retention_days != current.log_retention_days {
            crate::logging::archive::configure(lib.appearance.log_retention_days);
        }
        // 阈值立即生效：设置页改完就该看到新级别，不必等下次启动
        if let Some(level) = crate::logging::LogLevel::parse(&lib.appearance.log_level) {
            crate::logging::set_level(level);
        }
        // 只在跨过系统模糊的启用边界时重设材质，避免拖动圆角时闪烁。
        if window_effects::uses_system_blur(&lib.appearance)
            != window_effects::uses_system_blur(&current)
        {
            window_effects::apply(&app, &lib.appearance);
        }
        Ok(())
    })
}

#[tauri::command]
pub fn toggle_theme(state: LibState<'_>) -> Result<(), String> {
    with_library(&state, |lib| {
        lib.appearance.theme = if lib.appearance.theme == "dark" {
            "light".into()
        } else {
            "dark".into()
        };
        config::save_appearance(&lib.appearance)
    })
}

/// 界面语言。切换后下一次取文案就走新的资源。
#[tauri::command]
pub fn set_locale(state: LibState<'_>, locale: String) -> Result<(), String> {
    with_library(&state, |lib| {
        lib.appearance.locale = locale;
        config::save_appearance(&lib.appearance)
    })
}

#[tauri::command]
pub fn set_selected_game(state: LibState<'_>, name: String) -> Result<(), String> {
    with_library(&state, |lib| {
        lib.appearance.selected_game = name.trim().to_string();
        config::save_appearance(&lib.appearance)
    })
}

/// 记一次启动。最多保留 40 条，最新的在前。
#[tauri::command]
pub fn record_launch(state: LibState<'_>, name: String, at: i64) -> Result<(), String> {
    with_library(&state, |lib| {
        lib.appearance
            .launches
            .insert(0, crate::models::LaunchRecord { name, at });
        if lib.appearance.launches.len() > 40 {
            lib.appearance.launches.truncate(40);
        }
        config::save_appearance(&lib.appearance)
    })
}

#[tauri::command]
pub fn config_path() -> String {
    config::config_file_path_for_display()
}

/// 在资源管理器里显示配置文件所在目录。目录不存在（首次运行前）时静默成功：
/// 弹出资源管理器窗口即返回，窗口是否成功打开由系统处置，宿主不跟进。
#[tauri::command]
pub fn open_config_folder() -> Result<(), String> {
    let path = config::config_file_path_for_display();
    let target = if std::path::Path::new(&path).exists() {
        path
    } else {
        // 文件还没创建时退到其父目录
        match std::path::Path::new(&path).parent() {
            Some(dir) if dir.exists() => dir.to_string_lossy().into_owned(),
            _ => return Ok(()),
        }
    };

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg("/select,")
            .arg(&target)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(&target)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        compile_error!("仅支持 Windows 与 macOS");
    }
}
