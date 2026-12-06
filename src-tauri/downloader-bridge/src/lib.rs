//! 下载器模块装配壳：宿主（`meetstar-launcher`）经本 crate 接入下载器能力。
//!
//! 边界（AGENTS 第 2 节，对齐账户模块）：下载器逻辑全部在子模块仓
//! `MeetStar-Launcher.Downloader/src/`，本 crate 只有两条编译期路径：
//! - `downloader` feature 打开（且子模块已检出）：`#[path]` 把子模块源码编译进来，
//!   [`invoke`] 转发到子模块 `api::invoke`；
//! - 其余情况：[`invoke`] 返回 `DOWNLOADER_UNAVAILABLE`，界面按「下载器不可用」降级。
//!
//! 装配机制：子模块各源文件以 `bridge::` 模块平铺引入，子模块源码内部统一用
//! `crate::` 指回本 crate 根，因此根下用 `pub use bridge::*` 重导出，两侧源码零差异。
//! 子模块增删文件时同步下方模块表。依赖版本与子模块 `Cargo.toml` 保持一致。

#[cfg(feature = "downloader")]
mod bridge {
    // #[path] 相对「父模块目录」解析：bridge 是 lib.rs 的内联子模块，
    // 基准目录 downloader-bridge/src/bridge/，四级 ../ 回到主仓根。
    #[path = "../../../../MeetStar-Launcher.Downloader/src/api.rs"]
    pub mod api;
    #[path = "../../../../MeetStar-Launcher.Downloader/src/engine.rs"]
    pub mod engine;
    #[path = "../../../../MeetStar-Launcher.Downloader/src/errors.rs"]
    pub mod errors;
    #[path = "../../../../MeetStar-Launcher.Downloader/src/events.rs"]
    pub mod events;
    #[path = "../../../../MeetStar-Launcher.Downloader/src/plan.rs"]
    pub mod plan;
    #[path = "../../../../MeetStar-Launcher.Downloader/src/store.rs"]
    pub mod store;
}

// 子模块源码用 `crate::errors` / `crate::events` 等指回 crate 根，此处重导出
// 使这些路径在本 crate 同样成立。
#[cfg(feature = "downloader")]
pub use bridge::{api, engine, errors, events, plan, store};

// ---------- 前端事件桥接 ----------
//
// 下载器事件走 `AppHandle::emit(event_name, payload)` 直发：前端 `listen` 拿到的
// `e.payload` 就是子模块 `events.rs` 定义的 camelCase 业务载荷。下载器是子模块，
// 与账户同属装配边界之外，不经主仓 `bus/` 的 `Event { topic, source, payload }`
// 包装，避免前端再解一层。

use std::sync::OnceLock;

#[cfg(feature = "downloader")]
use tauri::Emitter;

static APP_HANDLE: OnceLock<tauri::AppHandle> = OnceLock::new();

/// 在 Builder 的 `setup` 阶段绑定句柄；之后引擎发出的事件才会推给前端。
/// 并发首调时可能已被别人 set 成功，以先到者为准。
pub fn attach(app: &tauri::AppHandle) {
    let _ = APP_HANDLE.set(app.clone());
}

/// 把子模块事件原样推给前端；句柄未绑定时丢弃并记日志，失败不向引擎抛错。
#[cfg(feature = "downloader")]
struct TauriSink;

#[cfg(feature = "downloader")]
impl events::EventSink for TauriSink {
    fn emit(&self, event: &str, payload: serde_json::Value) {
        match APP_HANDLE.get() {
            Some(app) => {
                // 子模块按 `downloader.progress` 这种点分名发事件，Tauri 的 emit 只接受
                // 字母数字与 - / : _，带点会被直接拒绝；这里与 `bus/bridge.rs::wire_name`
                // 用同一规则编码，前端 `api/downloader.ts` 解码回契约名。
                let wire = event.replace('.', "-");
                if let Err(error) = app.emit(&wire, payload) {
                    log::error!("下载器事件推送失败（{event}）：{error}");
                }
            }
            None => log::warn!("下载器事件在句柄绑定前发出（{event}），已丢弃"),
        }
    }
}

// ---------- 进程级引擎单例 ----------
//
// 任务表、并发闸门与进度循环都活在引擎实例里；每次调用新建实例会让在途任务
// 与 `status`/`list` 看到不同的任务表。数据目录只在首次调用时决定。

/// 下载引擎单例。`TauriSink` 作为事件出口注入，子模块内核不依赖 tauri。
#[cfg(feature = "downloader")]
pub fn engine(data_directory: &str) -> &'static std::sync::Arc<engine::DownloadEngine> {
    static INSTANCE: OnceLock<std::sync::Arc<engine::DownloadEngine>> = OnceLock::new();
    INSTANCE.get_or_init(|| api::build_engine(data_directory, Some(std::sync::Arc::new(TauriSink))))
}

/// 异步分发（与账户装配壳同语义）。feature 关闭（或子模块缺席）时一律
/// `DOWNLOADER_UNAVAILABLE`；打开时错误串形如
/// `DOWNLOADER_NETWORK: 连接被重置`，前端按冒号前的前缀分支。
pub async fn invoke(
    method: &str,
    payload: &serde_json::Value,
    data_directory: &str,
) -> Result<serde_json::Value, String> {
    #[cfg(feature = "downloader")]
    {
        api::invoke(engine(data_directory), method, payload).await
    }
    #[cfg(not(feature = "downloader"))]
    {
        let _ = (method, payload, data_directory);
        Err("DOWNLOADER_UNAVAILABLE: 当前构建未包含下载器模块".into())
    }
}

/// 模块标识：feature 打开即视为下载器模块随构建分发。
pub fn is_available() -> bool {
    cfg!(feature = "downloader")
}
