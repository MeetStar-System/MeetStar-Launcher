//! 订阅者契约与注册表。
//!
//! 订阅者按主题声明兴趣，`EventBus::publish` 按主题过滤后调用 `on_event`。
//! 新增订阅者必然带一个当前调用方（领域服务或插件），登记表不预留空位。

use std::sync::Arc;

use crate::bus::event::{Event, Topic};

/// 事件订阅者：实现方须是 `Send + Sync`，总线在跨线程上下文持有注册表。
pub trait Subscriber: Send + Sync {
    /// 稳定标识；卸载插件时按此标识摘除订阅者，同一标识重复注册由调用方避免。
    fn id(&self) -> &str;

    /// 该订阅者关心的主题集合。
    fn topics(&self) -> &[Topic];

    /// 收到一条匹配主题的事件；实现里避免长耗时操作。
    fn on_event(&self, event: &Event);
}

/// 注册表元素：`Arc` 让 `publish` 先克隆一份再释放总线锁，避免插件在
/// `on_event` 里发布新事件时重入同一个互斥量。
pub type SharedSubscriber = Arc<dyn Subscriber>;
