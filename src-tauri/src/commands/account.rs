//! 账户统一入口的装配边界。
//!
//! 宿主与账户服务的约定：
//! - 命令层只校验 account.* 方法名并将请求转发给账户服务；
//!   JSON 原样转进转出，错误码由处理器以稳定码字符串返回。
//! - 新增方法时同步维护 ACCOUNT_METHODS 与账户服务的分发表。
//! - 禁用 feature 时返回 ACCOUNT_UNAVAILABLE。缺少协议配置时返回 ACCOUNT_NOT_CONFIGURED。

#[cfg(feature = "accounts")]
const ACCOUNT_METHODS: &[&str] = &[
    "account.state",
    "account.restore",
    "account.signIn",
    "account.signOut",
    "account.profile",
    "account.bindings",
    "account.platforms",
    "account.steam.games",
    "account.epic.begin",
    "account.epic.status",
    "account.epic.cancel",
    "account.epic.open",
    "account.bind",
    "account.unbind",
    "account.register",
    "account.newsletter.get",
    "account.newsletter.set",
    "account.eula",
];

/// 账户统一入口。
///
/// 必须是 async 命令：同步命令由 Tauri 在主线程上执行，账户调用含网络往返
/// （登录、EULA、绑定最长 15s），期间窗口无法响应鼠标与拖拽，表现为「标题栏拖不动」。
/// async 命令跑在 Tauri 的异步运行时上，不占主线程。
///
/// `method` 是**不带** `account.` 前缀的方法名（前端 `account_invoke` 传 `"state"`、
/// `"signIn"`）。宿主只为路由而认识方法名：校验与转发都用同一份裸名，前缀只出现在
/// `ACCOUNT_METHODS` 这张全量表里。
#[cfg(feature = "accounts")]
#[tauri::command]
pub async fn account_invoke(
    method: String,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let bare_method = method.as_str();
    let qualified = format!("account.{bare_method}");
    if !ACCOUNT_METHODS.contains(&qualified.as_str()) {
        return Err(format!("METHOD_NOT_FOUND: 未知账户方法: {method}"));
    }

    let data_directory = crate::domain::config::default_directory()
        .to_string_lossy()
        .into_owned();
    crate::domain::account::invoke(bare_method, &payload, &data_directory)
        .await
        .map(|value| value.unwrap_or(serde_json::Value::Null))
}

#[cfg(not(feature = "accounts"))]
/// 保留账户 IPC 的参数契约，向界面返回 `ACCOUNT_UNAVAILABLE`。
#[tauri::command]
pub async fn account_invoke(
    method: String,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let _ = (method, payload);
    Err("ACCOUNT_UNAVAILABLE: 当前构建未包含账户模块".into())
}
