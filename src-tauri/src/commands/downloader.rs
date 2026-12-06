//! 下载器统一入口的装配边界。
//!
//! 边界（AGENTS 第 2 节，对齐账户模块）：
//! - 宿主不引用下载器的任何数据类型，也不知道各方法的语义，只做「方法名 → 处理器」表分发；
//!   JSON 原样转进转出，错误码由子模块以稳定码字符串返回。
//! - 方法名全集以 DOWNLOAD_METHODS 为准；新增方法时同步补这里与子模块分发表。
//! - 子模块缺席（--no-default-features）时所有调用以 DOWNLOADER_UNAVAILABLE 失败。

#[cfg(feature = "downloader")]
const DOWNLOAD_METHODS: &[&str] = &[
    "enqueue",
    "pause",
    "resume",
    "cancel",
    "status",
    "list",
    "remove",
    "configure",
];

/// 下载器统一入口。
///
/// 必须是 async 命令：同步命令由 Tauri 在主线程上执行，下载器的 `enqueue` 含
/// HEAD/Range 探测的网络往返，期间窗口无法响应鼠标与拖拽。async 命令跑在 Tauri
/// 的异步运行时上，不占主线程。
///
/// `method` 是裸方法名（前端 `downloader_invoke` 传 `"enqueue"`、`"status"`）。
/// 宿主只为路由而认识方法名，业务语义全部留在子模块桥接 crate 内。
#[cfg(feature = "downloader")]
#[tauri::command]
pub async fn downloader_invoke(
    method: String,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    if !DOWNLOAD_METHODS.contains(&method.as_str()) {
        return Err(format!("METHOD_NOT_FOUND: 未知下载器方法: {method}"));
    }

    let data_directory = crate::domain::config::default_directory()
        .to_string_lossy()
        .into_owned();
    downloader_bridge::invoke(&method, &payload, &data_directory).await
}

#[cfg(not(feature = "downloader"))]
#[tauri::command]
pub async fn downloader_invoke(
    _method: String,
    _payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    Err("DOWNLOADER_UNAVAILABLE: 当前构建未包含下载器模块".into())
}
