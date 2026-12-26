//! 插件总线订阅者。
//!
//! 已启用且被授予 `bus:subscribe` 的插件，按清单 `subscribes` 声明的主题
//! 注册到事件总线。事件到达时同步调用插件导出的 `on_event`；WASM 执行有
//! epoch 上限，失败记 `plugin.failed`，不阻断其余订阅者。
//!
//! 插件在 `on_event` 里调用 `host_log` 会发布 `log.written`，总线锁外分发
//! 时同一插件会被再次投递。本模块用线程内重入标记丢弃这类嵌套事件，
//! 避免递归调用 WASM 直到爆栈。

use std::cell::Cell;
use std::sync::Arc;

use crate::bus::event::{Event, Topic};
use crate::bus::subscriber::Subscriber;
use crate::plugins::permission;
use crate::plugins::{registry, runtime};

thread_local! {
    /// 当前线程是否正在分发某个插件的 `on_event`；按插件 id 记录活跃集合。
    static ACTIVE: Cell<Vec<String>> = const { Cell::new(Vec::new()) };
}

/// 订阅者标识前缀；与插件 id 拼接后作为总线的稳定标识。
const ID_PREFIX: &str = "plugin:";

/// 一个插件的订阅者实例；卸载时按 `subscription_id()` 摘除。
pub struct PluginSubscriber {
    subscription_id: String,
    plugin_id: String,
    topics: Vec<Topic>,
}

impl PluginSubscriber {
    /// 构造订阅者；主题已在 `manifest::validate` 里核对过白名单。
    pub fn new(plugin_id: String, topics: Vec<Topic>) -> Self {
        Self {
            subscription_id: subscription_id(&plugin_id),
            plugin_id,
            topics,
        }
    }
}

/// 插件 id 到总线订阅者标识；注册与摘除共用这一份。
pub fn subscription_id(plugin_id: &str) -> String {
    format!("{ID_PREFIX}{plugin_id}")
}

impl Subscriber for PluginSubscriber {
    fn id(&self) -> &str {
        &self.subscription_id
    }

    fn topics(&self) -> &[Topic] {
        &self.topics
    }

    fn on_event(&self, event: &Event) {
        // 嵌套事件（例如插件在回调里写日志触发 log.written）不再进 WASM。
        let entered = ACTIVE.with(|cell| {
            let mut stack = cell.take();
            if stack.iter().any(|id| id == &self.plugin_id) {
                cell.set(stack);
                return false;
            }
            stack.push(self.plugin_id.clone());
            cell.set(stack);
            true
        });
        if !entered {
            return;
        }
        let result = self.call_on_event(event);
        ACTIVE.with(|cell| {
            let mut stack = cell.take();
            stack.retain(|id| id != &self.plugin_id);
            cell.set(stack);
        });
        if let Err(error) = result {
            crate::logging::error(
                "plugins",
                &format!("{} 的 on_event 失败: {error:?}", self.plugin_id),
            );
            crate::bus::publish(Event::host(
                crate::bus::event::PLUGIN_FAILED,
                &serde_json::json!({
                    "id": self.plugin_id,
                    "code": "PLUGIN_WASM_FAILED",
                }),
            ));
        }
    }
}

impl PluginSubscriber {
    fn call_on_event(&self, event: &Event) -> Result<(), runtime::RuntimeError> {
        // 总线在锁外分发；停用前已取得的快照也应在执行前检查状态。
        if !registry::load()
            .installed
            .iter()
            .any(|plugin| plugin.id == self.plugin_id && plugin.enabled)
        {
            return Ok(());
        }
        let args = serde_json::json!({
            "topic": event.topic,
            "source": event.source,
            "payload": event.payload,
        })
        .to_string();
        runtime::call_export(&self.plugin_id, "on_event", &args).map(|_| ())
    }
}

/// 按当前注册表重建全部插件订阅者；启动时与安装、启停、卸载后调用。
pub fn refresh() {
    let registry_state = registry::load();
    let mut active: Vec<String> = Vec::new();
    for plugin in registry_state
        .installed
        .into_iter()
        .filter(|plugin| plugin.enabled)
    {
        let granted = registry_state
            .grants
            .iter()
            .find(|grant| grant.plugin_id == plugin.id)
            .map(|grant| grant.permissions.clone())
            .unwrap_or_default();
        if !granted
            .iter()
            .any(|item| item == permission::perm::BUS_SUBSCRIBE)
        {
            continue;
        }
        let manifest = match read_manifest(&plugin.id) {
            Some(value) => value,
            None => continue,
        };
        if manifest.subscribes.is_empty() {
            continue;
        }
        let topics: Vec<Topic> = manifest
            .subscribes
            .iter()
            .filter_map(|topic| {
                crate::bus::event::ALL_TOPICS
                    .iter()
                    .copied()
                    .find(|candidate| *candidate == topic.as_str())
            })
            .collect();
        active.push(subscription_id(&plugin.id));
        crate::bus::subscribe(Arc::new(PluginSubscriber::new(plugin.id.clone(), topics)));
    }
    // 不再有效的插件订阅者（如停用或卸载）按前缀摘除。
    crate::bus::prune(move |id| !id.starts_with(ID_PREFIX) || active.contains(&id.to_string()));
}

fn read_manifest(plugin_id: &str) -> Option<crate::plugins::manifest::Manifest> {
    let path = registry::plugin_dir(plugin_id).join("manifest.json");
    let json = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&json).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn subscription_id_is_stable() {
        assert_eq!(
            subscription_id("com.example.sample"),
            "plugin:com.example.sample"
        );
        let subscriber = PluginSubscriber::new("com.example.sample".into(), vec![]);
        assert_eq!(subscriber.id(), "plugin:com.example.sample");
    }

    #[test]
    fn nested_event_for_same_plugin_is_dropped() {
        let subscriber = PluginSubscriber::new("com.example.sample".into(), vec![]);
        ACTIVE.with(|cell| cell.set(vec!["com.example.sample".into()]));
        // 重入分支在调用 WASM 之前返回；没有插件文件时若走到 WASM 会因读文件失败而
        // 进入错误日志分支，这里用活跃栈仍保留来证明分发提前退出。
        subscriber.on_event(&Event::host(
            crate::bus::event::APPS_CHANGED,
            &serde_json::json!([]),
        ));
        ACTIVE.with(|cell| {
            assert_eq!(cell.take(), vec!["com.example.sample".to_string()]);
            cell.set(Vec::new());
        });
    }
}
