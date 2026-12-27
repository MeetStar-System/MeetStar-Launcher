//! 透明档系统模糊：把背景档位映射到窗口合成器的模糊材质。
//!
//! WebView 的 CSS 滤镜只作用于窗口内的绘制内容，照不到窗口下方的桌面，
//! 透明档的毛玻璃观感由系统合成器绘制：Windows 走 Acrylic，macOS 走
//! UnderWindowBackground。模糊半径由系统材质决定，前端滑杆（`.surface-veil`）
//! 继续控制叠回的画布色浓度，两层叠加构成最终观感。系统不支持对应材质时
//! 效果静默降级，透明档退化为无模糊的纯叠色。

use tauri::utils::config::WindowEffectsConfig;
use tauri::window::{Effect, EffectsBuilder};
use tauri::{AppHandle, Manager};

use crate::startup::MAIN_LABEL;

/// 透明档对应的系统模糊材质；其余档位返回 None 表示清除已有材质。
///
/// Windows 只识别 Acrylic / Blur / Mica 系，macOS 只识别 NSVisualEffect
/// 语义材质：两个平台各自取列表里自己认识的第一项，一份配置两端通用。
fn effects_for(background_kind: &str) -> Option<WindowEffectsConfig> {
    if background_kind != "none" {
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
pub fn apply(app: &AppHandle, background_kind: &str) {
    let Some(window) = app.get_webview_window(MAIN_LABEL) else {
        return;
    };
    if let Err(error) = window.set_effects(effects_for(background_kind)) {
        crate::logging::warn("appearance", &format!("应用窗口模糊材质失败：{error}"));
    }
}

#[cfg(test)]
mod tests {
    use super::effects_for;

    #[test]
    fn transparent_maps_to_blur_material() {
        let effects = effects_for("none").expect("透明档应有系统模糊材质");
        assert!(!effects.effects.is_empty());
    }

    #[test]
    fn other_kinds_clear_effects() {
        for kind in ["grid", "image"] {
            assert!(effects_for(kind).is_none(), "{kind} 档应清除已有材质");
        }
    }
}

/// 最小化时降低 WebView2 内存目标，恢复窗口时解除限制。旧运行时缺少接口时保留默认行为。
#[cfg(windows)]
pub fn update_memory_target(window: &tauri::Window, event: &tauri::WindowEvent) {
    use std::sync::atomic::{AtomicBool, Ordering};
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL,
    };
    use windows_core::Interface;
    static LOW: AtomicBool = AtomicBool::new(false);
    if window.label() != MAIN_LABEL
        || !matches!(
            event,
            tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(_)
        )
    {
        return;
    }
    let Ok(low) = window.is_minimized() else {
        return;
    };
    let Some(view) = window.get_webview_window(MAIN_LABEL) else {
        return;
    };
    if LOW.swap(low, Ordering::Relaxed) == low {
        return;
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
