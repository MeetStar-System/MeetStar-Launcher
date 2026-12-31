//! 账户领域服务，维护跨 IPC 调用共享的会话和授权进度。
//! 启用 accounts 后由构建脚本注入端点、响应字段映射和客户端参数。

#[cfg(feature = "accounts")]
mod api;
#[cfg(feature = "accounts")]
mod epic;
#[cfg(feature = "accounts")]
mod errors;
#[cfg(feature = "accounts")]
mod hawk;
#[cfg(feature = "accounts")]
mod json;
#[cfg(feature = "accounts")]
mod service;
#[cfg(feature = "accounts")]
mod session_store;
#[cfg(feature = "accounts")]
mod steam;

#[cfg(all(feature = "accounts", target_os = "windows"))]
pub(crate) mod steam_worker;
#[cfg(all(feature = "accounts", target_os = "windows"))]
mod workshop;

/// 构建脚本按平台与 DLL 在场情况生成的字节常量：Windows + accounts 且
/// `src-tauri/native/steam_api64.dll` 存在时为 `Some`，否则为 `None`。
/// 释放时机与落点见 `steam::resolve_library_path`。
#[cfg(all(feature = "accounts", target_os = "windows"))]
mod steam_dll {
    include!(concat!(env!("OUT_DIR"), "/steam_dll.rs"));
}

#[cfg(feature = "accounts")]
mod protocol {
    include!(concat!(env!("OUT_DIR"), "/account_protocol.rs"));
}

// 实机验证测试（#[ignore]，显式 --ignored 执行）
#[cfg(all(test, feature = "accounts", target_os = "windows"))]
mod steam_real;

// 账户会话与 Epic 授权进度跨命令存活。Tauri 的异步运行时负责后台轮询。
#[cfg(feature = "accounts")]
fn service(data_directory: &str) -> &'static service::AccountService {
    static INSTANCE: std::sync::OnceLock<service::AccountService> = std::sync::OnceLock::new();
    INSTANCE.get_or_init(|| service::AccountService::new(data_directory))
}

/// 异步分发账户方法。缺少协议配置时返回 ACCOUNT_NOT_CONFIGURED。
#[cfg(feature = "accounts")]
pub async fn invoke(
    method: &str,
    payload: &serde_json::Value,
    data_directory: &str,
) -> Result<Option<serde_json::Value>, String> {
    if !protocol::IS_CONFIGURED {
        return Err("ACCOUNT_NOT_CONFIGURED: 缺少账户协议构建配置".into());
    }

    // 单例：会话必须跨调用存活，否则 signIn 之后 profile 立刻报会话失效
    let module = service(data_directory);
    let outcome: Result<Option<serde_json::Value>, errors::AccountError> = match method {
        "state" => Ok(Some(module.state())),
        "signIn" => module.sign_in(payload).await.map(Some),
        "restore" => module.restore().await,
        "signOut" => module.sign_out().map(|_| None),
        "profile" => module.profile().await.map(Some),
        "bindings" => module.bindings().await.map(Some),
        "platforms" => Ok(Some(module.platforms())),
        "steam.games" => Ok(Some(steam::find_paradox_games_payload())),
        "epic.begin" => module.epic_begin().await.map(Some),
        "epic.status" => Ok(Some(module.epic_status())),
        "epic.open" => {
            module.epic_open();
            Ok(None)
        }
        "epic.cancel" => {
            module.epic_cancel();
            Ok(None)
        }
        "bind" => module.bind(payload).await.map(|_| None),
        "unbind" => module.unbind(payload).await.map(|_| None),
        "register" => module.register(payload).await.map(|_| None),
        "newsletter.get" => module.newsletter_get().await.map(Some),
        "newsletter.set" => module.newsletter_set(payload).await.map(|_| None),
        "eula" => module.eula().await.map(Some),
        other => Err(errors::AccountError::new(
            errors::AccountErrorKind::InvalidParameter,
            format!("未知账户方法: {other}"),
        )),
    };
    outcome.map_err(|error| error.render())
}

/// 是否编译了账户服务并注入完整的协议参数。
pub fn is_available() -> bool {
    #[cfg(feature = "accounts")]
    return protocol::IS_CONFIGURED;

    #[cfg(not(feature = "accounts"))]
    false
}

#[cfg(all(test, feature = "accounts"))]
mod tests {
    use super::*;

    #[tokio::test]
    async fn account_state_follows_the_build_configuration() {
        let directory = tempfile::tempdir().unwrap();
        let result = invoke(
            "state",
            &serde_json::Value::Null,
            &directory.path().to_string_lossy(),
        )
        .await;

        if is_available() {
            let state = result.unwrap().unwrap();
            assert_eq!(state["signedIn"], false);
        } else {
            assert!(result.unwrap_err().starts_with("ACCOUNT_NOT_CONFIGURED:"));
        }
    }
}

/// 请求只修改当前游戏的单个工坊条目。
#[derive(Clone, Copy, serde::Serialize, serde::Deserialize)]
#[cfg_attr(
    not(all(feature = "accounts", target_os = "windows")),
    allow(dead_code)
)]
pub(crate) enum WorkshopChange {
    Subscribe(u64),
    Unsubscribe(u64),
}

/// 未指定变更时只读订阅列表。接口不可用时由调用方保留本机模组和网页入口。
pub(crate) fn workshop_subscriptions(
    app_id: u32,
    change: Option<WorkshopChange>,
) -> Result<Vec<String>, String> {
    #[cfg(all(feature = "accounts", target_os = "windows"))]
    {
        steam_worker::subscriptions(app_id, change)
    }
    #[cfg(not(all(feature = "accounts", target_os = "windows")))]
    {
        let _ = (app_id, change);
        Err("MOD_UNSUPPORTED: 当前构建不支持 Steam 订阅查询".into())
    }
}

/// 查询已登录账号可见的当前游戏工坊。客户端不可用时页面保留官方入口。
pub(crate) fn workshop_search(
    app_id: u32,
    query: &str,
    sort: crate::domain::mods::online::WorkshopSort,
    page: u32,
    tag: &str,
) -> Result<crate::domain::mods::online::WorkshopPage, String> {
    #[cfg(all(feature = "accounts", target_os = "windows"))]
    {
        steam_worker::search(app_id, query, sort, page, tag)
    }
    #[cfg(not(all(feature = "accounts", target_os = "windows")))]
    {
        let _ = (app_id, query, sort, page, tag);
        Err("MOD_UNSUPPORTED: 当前构建不支持 Steam 工坊浏览".into())
    }
}
