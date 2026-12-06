//! 前端事件桥接：把总线事件经 Tauri `emit` 推给 WebView。
//!
//! Tauri 2 `core:event` 的 `allow-emit` 由 `capabilities/default.json` 提供；
//! 构建前核对 `gen/schemas/acl-manifests.json` 的权限项。
//!
//! 契约名与传输名分开：总线主题用点分（`apps.changed`），但 Tauri 的 `emit`
//! 只接受字母数字与 `-` `/` `:` `_`（`event_name.rs` 的 `is_event_name_valid`），
//! 带点的名字直接返回 `IllegalEventName`。因此 [`wire_name`] 把主题编码成
//! 合法名字再发，前端 `api/bus.ts` 用同一规则解码回契约名——主题字符串本身
//! 不变，仍是前端订阅与插件订阅依据的对外契约。

use tauri::{Emitter, Manager};

use crate::bus::event::Event;

/// 契约主题 → Tauri 可接受的事件名：点分换成连字符。
///
/// 前端 `api/bus.ts` 的 `wireName` 必须给出同样结果，两侧由
/// `bus::bridge::tests::wire_name_matches_frontend_rule` 与前端单测各自锁定。
pub fn wire_name(topic: &str) -> String {
    topic.replace('.', "-")
}

/// 把事件推给所有窗口。
///
/// 推送失败只写文件、不发布 `log.written`：`logging::error` 会发布该事件，
/// 而它的推送走这条路，反过来又失败，形成无限递归（实测一次推送失败会刷出
/// 上百条错误行）。窗口句柄无效或序列化失败时同样不外抛。
pub fn emit_to_frontend(app: &tauri::AppHandle, event: &Event) {
    if let Err(error) = app.emit(&wire_name(event.topic), event) {
        crate::logging::write_raw(
            crate::logging::appender::LogLevel::Error,
            "bus",
            &format!("前端事件推送失败（{}）: {error}", event.topic),
        );
    }
}

/// 在 Builder 装配阶段绑定句柄，之后 `bus::publish` 才会向前端推事件。
pub fn attach(app: &tauri::AppHandle) {
    if let Ok(mut bus) = crate::bus::bus().lock() {
        bus.set_app_handle(app.clone());
    }
}

/// 页面加载后推一次整表，让首帧不闪；后续刷新走订阅，这里只做提前量。
/// 参数用 `Webview`：Tauri 的 `on_page_load` 回调给的是它，且同样实现 `Manager` / `Emitter`。
pub fn push_initial_state(window: &tauri::Webview) {
    let state = window.state::<crate::domain::library::SharedLibrary>();
    let (items, appearance) = {
        let lib = state.lock().expect("库状态锁被毒化");
        (lib.items.clone(), lib.appearance.clone())
    };
    let _ = window.emit(
        &wire_name(crate::bus::event::APPS_CHANGED),
        crate::bus::event::Event::host(crate::bus::event::APPS_CHANGED, &items),
    );
    let _ = window.emit(
        &wire_name(crate::bus::event::APPEARANCE_CHANGED),
        crate::bus::event::Event::host(crate::bus::event::APPEARANCE_CHANGED, &appearance),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wire_name_replaces_dots_with_dashes() {
        assert_eq!(wire_name("apps.changed"), "apps-changed");
        assert_eq!(wire_name("log.written"), "log-written");
        assert_eq!(wire_name("plugin.openRequested"), "plugin-openRequested");
    }

    #[test]
    fn wire_name_is_accepted_by_tauri_rules() {
        // 与 tauri 的 is_event_name_valid 逐字对齐：字母数字与 - / : _
        fn valid(name: &str) -> bool {
            name.chars()
                .all(|c| c.is_alphanumeric() || c == '-' || c == '/' || c == ':' || c == '_')
        }
        for topic in crate::bus::event::ALL_TOPICS {
            assert!(valid(&wire_name(topic)), "{topic} 的传输名不合法");
        }
    }
}
