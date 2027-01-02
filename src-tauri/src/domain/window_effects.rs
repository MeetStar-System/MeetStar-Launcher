//! 主窗口装饰、Windows 原生区域裁剪和透明档系统模糊。
//!
//! WebView 的 CSS 滤镜只作用于窗口内的绘制内容，照不到窗口下方的桌面，
//! 透明档的毛玻璃观感由系统合成器绘制：Windows 走 Acrylic，macOS 走
//! UnderWindowBackground。模糊半径由系统材质决定，前端滑杆（`.surface-veil`）
//! 继续控制叠回的画布色浓度，两层叠加构成最终观感。系统不支持对应材质时
//! 效果静默降级，透明档退化为无模糊的纯叠色。

use tauri::utils::config::WindowEffectsConfig;
use tauri::window::{Effect, EffectsBuilder};
use tauri::{AppHandle, Manager};

use crate::models::AppearanceSettings;
use crate::startup::MAIN_LABEL;

/// 主窗口创建或用户修改窗体时同步装饰。失败时由保存入口恢复上次配置。
pub fn apply_frame(
    app: &AppHandle,
    settings: &AppearanceSettings,
    change_mode: bool,
) -> Result<(), String> {
    let window = app.get_window(MAIN_LABEL).ok_or("主窗口未创建")?;
    if change_mode {
        let system = settings.window_frame == "system";
        window.set_decorations(system).map_err(|e| e.to_string())?;
        if !system {
            window
                .set_shadow(settings.window_frame == "customShadow")
                .map_err(|e| e.to_string())?;
        }
    }
    #[cfg(windows)]
    clip_window(&window, settings)?;
    Ok(())
}

// CSS squircle 的四次超椭圆。按物理像素行中心采样，避免右侧和底部多出一列。
#[cfg(any(windows, test))]
fn corner_inset(radius: i32, row: i32) -> i32 {
    let r = f64::from(radius);
    let y = r - f64::from(row) - 0.5;
    (r - (r.powi(4) - y.powi(4)).sqrt().sqrt()).round() as i32
}

#[cfg(windows)]
fn clip_window(window: &tauri::Window, settings: &AppearanceSettings) -> Result<(), String> {
    use windows_sys::Win32::{
        Foundation::RECT,
        Graphics::Gdi::{
            CombineRgn, CreateRectRgn, DeleteObject, SetRectRgn, SetWindowRgn, RGN_OR,
        },
        UI::{
            HiDpi::GetDpiForWindow,
            WindowsAndMessaging::{GetWindowRect, IsIconic, IsZoomed},
        },
    };
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
    let custom = settings.window_frame == "custom" && settings.window_radius > 0;
    let fullscreen = custom && window.is_fullscreen().map_err(|e| e.to_string())?;
    // 区域相对整个 HWND，使用物理像素。SetWindowRgn 成功后系统接管区域句柄。
    unsafe {
        let mut region = std::ptr::null_mut();
        if custom && !fullscreen && IsZoomed(hwnd) == 0 {
            if IsIconic(hwnd) != 0 {
                return Ok(());
            }
            let mut rect = std::mem::zeroed::<RECT>();
            if GetWindowRect(hwnd, &mut rect) == 0 {
                return Err(std::io::Error::last_os_error().to_string());
            }
            let width = rect.right - rect.left;
            let height = rect.bottom - rect.top;
            if width <= 0 || height <= 0 {
                return Ok(());
            }
            let radius = ((settings.window_radius * GetDpiForWindow(hwnd) as i32 + 48) / 96)
                .min(width / 2)
                .min(height / 2);
            let strip = CreateRectRgn(0, 0, 0, 0);
            if strip.is_null() {
                return Err("创建圆角条带失败".into());
            }
            region = CreateRectRgn(0, radius, width, height - radius);
            if region.is_null() {
                DeleteObject(strip);
                return Err("创建窗口圆角区域失败".into());
            }
            for row in 0..radius {
                let inset = corner_inset(radius, row);
                for top in [row, height - row - 1] {
                    if SetRectRgn(strip, inset, top, width - inset, top + 1) == 0
                        || CombineRgn(region, region, strip, RGN_OR) == 0
                    {
                        DeleteObject(strip);
                        DeleteObject(region);
                        return Err("合并窗口圆角区域失败".into());
                    }
                }
            }
            DeleteObject(strip);
        }
        if SetWindowRgn(hwnd, region, 1) == 0 {
            if !region.is_null() {
                DeleteObject(region);
            }
            return Err("应用窗口区域失败".into());
        }
    }
    Ok(())
}

/// 缩放或跨屏时更新自绘区域。切换装饰同步触发的尺寸事件由保存入口统一处理。
#[cfg(windows)]
pub fn resize_frame(window: &tauri::Window, event: &tauri::WindowEvent) {
    if window.label() != MAIN_LABEL
        || !matches!(
            event,
            tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. }
        )
    {
        return;
    }
    let Some(lib) = window.try_state::<crate::domain::library::SharedLibrary>() else {
        return;
    };
    let Ok(guard) = lib.try_lock() else { return };
    if guard.appearance.window_frame == "custom" && guard.appearance.window_radius > 0 {
        if let Err(error) = clip_window(window, &guard.appearance) {
            crate::logging::warn("appearance", &error);
        }
    }
}

/// Windows 的 Acrylic 仍会在窗口区域外绘制矩形底色，纯自绘圆角只保留网页叠色。
pub(crate) fn uses_system_blur(settings: &AppearanceSettings) -> bool {
    settings.background_kind == "none"
        && !(cfg!(windows) && settings.window_frame == "custom" && settings.window_radius > 0)
}

/// 不使用系统模糊时返回 None，清除上一次的材质。
///
/// Windows 只识别 Acrylic / Blur / Mica 系，macOS 只识别 NSVisualEffect
/// 语义材质：两个平台各自取列表里自己认识的第一项，一份配置两端通用。
fn effects_for(settings: &AppearanceSettings) -> Option<WindowEffectsConfig> {
    if !uses_system_blur(settings) {
        return None;
    }
    Some(
        EffectsBuilder::new()
            .effect(Effect::Acrylic)
            .effect(Effect::UnderWindowBackground)
            .build(),
    )
}

/// 按背景档位给主窗口套上或清除系统模糊材质。
///
/// 主窗口不存在（启动早期或已销毁）时静默跳过，下一次背景档位变化会重新
/// 套用；套用失败只记日志，不影响外观设置的落盘。
pub fn apply(app: &AppHandle, settings: &AppearanceSettings) {
    let Some(window) = app.get_window(MAIN_LABEL) else {
        return;
    };
    if let Err(error) = window.set_effects(effects_for(settings)) {
        crate::logging::warn("appearance", &format!("应用窗口模糊材质失败：{error}"));
    }
}

/// 最小化时降低 WebView2 内存目标，恢复窗口时解除限制。旧运行时缺少接口时保留默认行为。
#[cfg(windows)]
pub fn update_memory_target(window: &tauri::Window, event: &tauri::WindowEvent) {
    if window.label() != MAIN_LABEL
        || !matches!(
            event,
            tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(_)
        )
    {
        return;
    }
    let Ok(low) = window
        .is_minimized()
        .and_then(|m| window.is_visible().map(|v| m || !v))
    else {
        return;
    };
    let Some(view) = window.get_webview_window(MAIN_LABEL) else {
        return;
    };
    set_memory_target(&view, low);
}

/// 隐藏窗口可能不触发尺寸事件，托盘操作需主动同步内存目标。
#[cfg(windows)]
pub(crate) fn set_memory_target<R: tauri::Runtime>(view: &tauri::WebviewWindow<R>, low: bool) {
    use std::sync::atomic::{AtomicBool, Ordering};
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL,
    };
    use windows_core::Interface;
    static LOW: AtomicBool = AtomicBool::new(false);
    if LOW.swap(low, Ordering::Relaxed) == low {
        return;
    }
    if low {
        super::artwork::trim_background();
    }
    if let Err(e) = view.with_webview(move |webview| {
        // COM 控制器只能在 WebView 的 UI 线程上访问。
        let result = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|v| v.cast::<ICoreWebView2_19>())
                .and_then(|v| {
                    v.SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL(i32::from(
                        low,
                    )))
                })
        };
        if let Err(e) = result {
            crate::logging::warn("webview", &e.to_string())
        }
    }) {
        crate::logging::warn("webview", &e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::{corner_inset, effects_for, AppearanceSettings};

    #[test]
    fn continuous_corners_follow_dpi_and_stay_inside_window() {
        for radius in [1, 8, 10, 12, 16, 32, 48, 64, 96] {
            let mut previous = radius;
            for row in 0..radius {
                let inset = corner_inset(radius, row);
                assert!((0..=previous).contains(&inset));
                previous = inset;
            }
            assert_eq!(previous, 0);
        }
        assert_eq!(corner_inset(32, 0), 16);
    }

    #[test]
    fn transparent_maps_to_blur_material() {
        let effects = effects_for(&AppearanceSettings {
            background_kind: "none".into(),
            window_frame: "customShadow".into(),
            ..Default::default()
        })
        .expect("透明档应有系统模糊材质");
        assert!(!effects.effects.is_empty());
    }

    #[cfg(windows)]
    #[test]
    fn transparent_custom_corners_exclude_rectangular_acrylic() {
        let mut settings = AppearanceSettings {
            background_kind: "none".into(),
            window_frame: "custom".into(),
            ..Default::default()
        };
        for radius in [0, 8, 32, 0] {
            settings.window_radius = radius;
            assert_eq!(effects_for(&settings).is_some(), radius == 0);
        }
    }

    #[test]
    fn other_kinds_clear_effects() {
        for kind in ["grid", "image"] {
            let settings = AppearanceSettings {
                background_kind: kind.into(),
                ..Default::default()
            };
            assert!(effects_for(&settings).is_none(), "{kind} 档应清除已有材质");
        }
    }
}
