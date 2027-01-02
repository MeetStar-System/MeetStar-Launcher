//! 事件类型与稳定主题常量。
//!
//! 主题字符串是前端 `listen` 与插件订阅依据的对外契约，改动前同步
//! `docs/development.md`「契约」与前端语言包。

use serde::Serialize;

/// 事件主题：`&'static str` 让订阅表与 `emit` 共用同一份常量。
pub type Topic = &'static str;

pub const MODTASKS_CHANGED: Topic = "modtasks.changed";
pub const MODS_FILES: Topic = "mods.files";
pub const COLLECTIONS_PROGRESS: Topic = "collections.progress";
pub const WORKSHOP_CHANGED: Topic = "mods.workshop.changed";
/// 实例诊断状态。
pub const DIAGNOSTICS_CHANGED: Topic = "diagnostics.changed";
pub const LAUNCH_TASKS_CHANGED: Topic = "launch.tasks.changed";
pub const RUNTIME_CHANGED: Topic = "runtime.changed";
pub const SESSIONS_CHANGED: Topic = "sessions.changed";
pub const APPS_CHANGED: Topic = "apps.changed";
pub const APPEARANCE_CHANGED: Topic = "appearance.changed";
pub const MODPACKS_CHANGED: Topic = "modpacks.changed";
pub const LOG_WRITTEN: Topic = "log.written";
pub const PLUGIN_INSTALLED: Topic = "plugin.installed";
pub const PLUGIN_UNINSTALLED: Topic = "plugin.uninstalled";
pub const PLUGIN_FAILED: Topic = "plugin.failed";

/// 全部主题：事件审计订阅者按此订阅所有事件；新增主题时同步补这里。
/// 插件 `host_bus_publish` 与清单 `subscribes` 都按这份白名单校验。
pub const ALL_TOPICS: &[Topic] = &[
    MODTASKS_CHANGED,
    MODS_FILES,
    COLLECTIONS_PROGRESS,
    DIAGNOSTICS_CHANGED,
    WORKSHOP_CHANGED,
    LAUNCH_TASKS_CHANGED,
    RUNTIME_CHANGED,
    SESSIONS_CHANGED,
    APPS_CHANGED,
    APPEARANCE_CHANGED,
    MODPACKS_CHANGED,
    LOG_WRITTEN,
    PLUGIN_INSTALLED,
    PLUGIN_UNINSTALLED,
    PLUGIN_FAILED,
];

/// 事件来源：前端据此区分宿主事件与插件事件。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum EventSource {
    Host,
    Plugin,
}

/// 一条领域事件：主题、来源与 JSON 载荷。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub topic: Topic,
    pub source: EventSource,
    pub payload: serde_json::Value,
}

impl Event {
    /// 构造宿主事件；载荷序列化失败时回落为 null，调用方的数据形状由单测锁定。
    pub fn host<T: Serialize>(topic: Topic, payload: &T) -> Self {
        Self {
            topic,
            source: EventSource::Host,
            payload: serde_json::to_value(payload).unwrap_or(serde_json::Value::Null),
        }
    }

    /// 构造插件事件；插件发布时由总线填入来源，载荷是插件传入的 JSON。
    pub fn plugin(topic: Topic, payload: serde_json::Value) -> Self {
        Self {
            topic,
            source: EventSource::Plugin,
            payload,
        }
    }
}
