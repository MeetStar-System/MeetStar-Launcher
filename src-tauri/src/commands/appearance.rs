//! 外观设置与配置目录命令。
//!
//! 外观写入的唯一入口：逐字段过 `normalize` 守卫后落盘，再由 `bus/` 发布
//! `appearance.changed`。平台范围仅 Windows 与 macOS，`open_config_folder`
//! 在其他目标 `compile_error!`。

use crate::commands::{normalize, with_library, LibState};
use crate::domain::config;
use crate::models::AppearanceSettings;

/// 整份外观设置拉取（页面启动时初始化用）。
#[tauri::command]
pub fn get_appearance(state: LibState<'_>) -> Result<AppearanceSettings, String> {
    with_library(&state, |lib| Ok(lib.appearance.clone()))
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
        next.log_level = normalize::log_level(&next.log_level, &current.log_level);

        // 前端壁纸也可存在 IndexedDB，路径与背景档位各自保存。
        next.wallpaper_path = next.wallpaper_path.trim().to_string();

        normalize::window(&mut next, &current.window_frame);
        let change_mode = current.window_frame != next.window_frame;
        let change_frame = change_mode || current.window_radius != next.window_radius;
        let save = || {
            if change_frame {
                crate::domain::window_effects::apply_frame(&app, &next, change_mode)?;
            }
            config::save_appearance(&next)
        };
        if let Err(error) = save() {
            if change_frame {
                if let Err(restore_error) =
                    crate::domain::window_effects::apply_frame(&app, &current, change_mode)
                {
                    crate::logging::warn("appearance", &restore_error);
                }
            }
            return Err(error);
        }
        lib.appearance = next;
        // 阈值立即生效：设置页改完就该看到新级别，不必等下次启动
        if let Some(level) = crate::logging::LogLevel::parse(&lib.appearance.log_level) {
            crate::logging::set_level(level);
        }
        // 透明档由系统合成器绘制模糊：档位变化时同步窗口材质，避免同档位
        // 保存（拖滑杆时高频落盘）反复套用导致模糊层闪烁
        if lib.appearance.background_kind != current.background_kind {
            let kind = lib.appearance.background_kind.clone();
            crate::domain::window_effects::apply(&app, &kind);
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
