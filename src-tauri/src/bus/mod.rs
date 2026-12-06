//! 事件总线：领域服务发布事件，总线按主题分发到 Rust 订阅者与前端。
//!
//! 事件名与载荷是对外契约，登记在 `docs/development.md`「契约」。
//! `publish` 同步分发：订阅者只做轻量处理，插件的耗时执行放到独立工作线程。

pub mod bridge;
pub mod event;
pub mod subscriber;

use std::sync::{Arc, Mutex, OnceLock};

use event::{Event, ALL_TOPICS};
use subscriber::{SharedSubscriber, Subscriber};

/// 进程内总线注册表；`OnceLock` 让命令层与领域服务无需经 Tauri State 传递。
static BUS: OnceLock<Mutex<EventBus>> = OnceLock::new();

/// 事件总线：按主题保存订阅者，`publish` 按主题过滤后逐个分发。
pub struct EventBus {
    subscribers: Vec<SharedSubscriber>,
    app_handle: Option<tauri::AppHandle>,
}

impl EventBus {
    fn new() -> Self {
        Self {
            subscribers: Vec::new(),
            app_handle: None,
        }
    }

    /// 注册一个订阅者；同 `id` 已存在时替换，安装与卸载都走这条路径。
    pub fn subscribe(&mut self, subscriber: SharedSubscriber) {
        self.subscribers.retain(|item| item.id() != subscriber.id());
        self.subscribers.push(subscriber);
    }

    /// 只保留 `keep` 返回 true 的订阅者；插件订阅重建时清理已卸载项。
    pub fn retain(&mut self, keep: impl Fn(&str) -> bool) {
        self.subscribers.retain(|item| keep(item.id()));
    }

    /// 绑定 Tauri 句柄，`publish` 时同时把事件推给前端。
    pub fn set_app_handle(&mut self, handle: tauri::AppHandle) {
        self.app_handle = Some(handle);
    }

    /// 取本次分发所需的订阅者快照与前端句柄；调用方在锁外执行回调，
    /// 避免订阅者的 `on_event` 再次发布事件时重入同一个互斥量。
    pub fn dispatch_plan(
        &self,
        topic: event::Topic,
    ) -> (Vec<SharedSubscriber>, Option<tauri::AppHandle>) {
        let matched = self
            .subscribers
            .iter()
            .filter(|subscriber| subscriber.topics().contains(&topic))
            .cloned()
            .collect();
        (matched, self.app_handle.clone())
    }
}

/// 取得全局总线；首次调用时初始化并注册事件审计订阅者。
/// 审计订阅者是 `Subscriber` 的第一期真实调用方：把每条事件记进诊断日志。
pub fn bus() -> &'static Mutex<EventBus> {
    BUS.get_or_init(|| {
        let mut bus = EventBus::new();
        bus.subscribe(Arc::new(AuditSubscriber {
            topics: ALL_TOPICS.to_vec(),
        }));
        Mutex::new(bus)
    })
}

/// 审计主题过滤：`log.written` 不记。
///
/// 它由「写一行日志」派生，记它等于每条日志再多一条审计行（实测占全部落盘行
/// 三成）。审计的目的是排查事件流，日志事件自身没有诊断价值。
fn should_audit(topic: event::Topic) -> bool {
    topic != event::LOG_WRITTEN
}

/// 事件审计订阅者：记录主题与来源，供日志查看器检索事件流。
struct AuditSubscriber {
    topics: Vec<event::Topic>,
}

impl Subscriber for AuditSubscriber {
    fn id(&self) -> &str {
        "host.audit"
    }

    fn topics(&self) -> &[event::Topic] {
        &self.topics
    }

    fn on_event(&self, event: &Event) {
        if !should_audit(event.topic) {
            return;
        }
        // 走 debug 而非 write_raw：阈值由用户设置承载，关掉 DEBUG 后审计也一并静默
        crate::logging::debug(
            "bus",
            &format!("event: {} from={:?}", event.topic, event.source),
        );
    }
}

/// 发布事件的便捷入口：先在锁内取分发计划，锁外执行回调。
/// 锁被毒化时只记日志；领域服务状态已落盘，事件丢失只影响刷新。
pub fn publish(event: Event) {
    let Ok(guard) = bus().lock() else {
        crate::logging::error("bus", "总线锁被毒化，事件未分发");
        return;
    };
    let (subscribers, handle) = guard.dispatch_plan(event.topic);
    drop(guard);
    for subscriber in subscribers {
        subscriber.on_event(&event);
    }
    if let Some(handle) = handle {
        bridge::emit_to_frontend(&handle, &event);
    }
}

/// 注册订阅者；同 `id` 覆盖旧实例。
pub fn subscribe(subscriber: SharedSubscriber) {
    let Ok(mut guard) = bus().lock() else {
        crate::logging::error("bus", "总线锁被毒化，订阅未登记");
        return;
    };
    guard.subscribe(subscriber);
}

/// 按前缀清理订阅者；`refresh()` 重建插件订阅时用 `retain` 一次完成摘除，
/// 不留无调用方的 `unsubscribe` 包装。
pub fn prune(keep: impl Fn(&str) -> bool + Send + Sync + 'static) {
    let Ok(mut guard) = bus().lock() else {
        crate::logging::error("bus", "总线锁被毒化，订阅未清理");
        return;
    };
    guard.retain(keep);
}

#[cfg(test)]
mod tests {
    use super::*;
    use event::{Topic, APPEARANCE_CHANGED, APPS_CHANGED};
    use std::sync::{Arc, Mutex};

    struct RecordingSubscriber {
        id: String,
        topics: Vec<Topic>,
        seen: Arc<Mutex<Vec<String>>>,
    }

    impl Subscriber for RecordingSubscriber {
        fn id(&self) -> &str {
            &self.id
        }

        fn topics(&self) -> &[Topic] {
            &self.topics
        }

        fn on_event(&self, event: &Event) {
            self.seen.lock().unwrap().push(event.topic.to_string());
        }
    }

    fn event(topic: Topic) -> Event {
        Event {
            topic,
            source: event::EventSource::Host,
            payload: serde_json::json!({"ok": true}),
        }
    }

    fn dispatch(bus: &EventBus, topic: Topic) {
        let (subscribers, _) = bus.dispatch_plan(topic);
        for subscriber in subscribers {
            subscriber.on_event(&event(topic));
        }
    }

    #[test]
    fn subscriber_receives_matching_topic_only() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let mut bus = EventBus::new();
        bus.subscribe(Arc::new(RecordingSubscriber {
            id: "a".into(),
            topics: vec![APPS_CHANGED],
            seen: seen.clone(),
        }));
        dispatch(&bus, APPS_CHANGED);
        dispatch(&bus, APPEARANCE_CHANGED);
        assert_eq!(*seen.lock().unwrap(), vec![APPS_CHANGED.to_string()]);
    }

    #[test]
    fn multiple_subscribers_all_receive() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let mut bus = EventBus::new();
        for index in 0..2 {
            bus.subscribe(Arc::new(RecordingSubscriber {
                id: format!("s{index}"),
                topics: vec![APPS_CHANGED],
                seen: seen.clone(),
            }));
        }
        dispatch(&bus, APPS_CHANGED);
        assert_eq!(seen.lock().unwrap().len(), 2);
    }

    #[test]
    fn duplicate_id_replaces_previous_subscriber() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let mut bus = EventBus::new();
        for _ in 0..2 {
            bus.subscribe(Arc::new(RecordingSubscriber {
                id: "same".into(),
                topics: vec![APPS_CHANGED],
                seen: seen.clone(),
            }));
        }
        dispatch(&bus, APPS_CHANGED);
        assert_eq!(seen.lock().unwrap().len(), 1);
    }

    #[test]
    fn retain_removes_by_id() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let mut bus = EventBus::new();
        bus.subscribe(Arc::new(RecordingSubscriber {
            id: "gone".into(),
            topics: vec![APPS_CHANGED],
            seen: seen.clone(),
        }));
        bus.retain(|id| id != "gone");
        dispatch(&bus, APPS_CHANGED);
        assert!(seen.lock().unwrap().is_empty());
    }

    #[test]
    fn publish_without_subscribers_is_noop() {
        let bus = EventBus::new();
        dispatch(&bus, APPS_CHANGED);
    }

    #[test]
    fn audit_skips_log_written_only() {
        assert!(!should_audit(event::LOG_WRITTEN));
        assert!(should_audit(APPS_CHANGED));
        assert!(should_audit(event::PLUGIN_FAILED));
    }
}
