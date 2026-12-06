//! 账户模块装配壳：宿主（`meetstar-launcher`）经本 crate 接入账户能力。
//!
//! 边界（AGENTS 第 2 节）：账户逻辑全部在私有子模块仓
//! `MeetStar-Launcher.Accounts/bridge-rust/src/`，本 crate 只有两条编译期路径：
//! - `accounts` feature 打开（且子模块已检出）：`#[path]` 把子模块源码编译进来，
//!   [`invoke`] 转发到 `AccountModule::invoke`；
//! - 其余情况：[`invoke`] 返回 `ACCOUNT_UNAVAILABLE`，界面按「账户模块不可用」降级。
//!
//! 装配机制：子模块各源文件以 bridge:: 模块平铺引入，子模块源码内部统一用
//! `crate::` 指回本 crate 根——因此根下用 `pub use bridge::*` 把各模块重导出，
//! 两侧源码零差异（子模块 lib.rs 经 include! 引入，其中的 mod 声明被桥接模块表
//! 替代，见下方说明）。子模块增删文件时同步 bridge 模块表。
//!
//! 依赖版本与子模块 `bridge-rust/Cargo.toml` 保持一致，改动两边同步。

#[cfg(feature = "accounts")]
mod bridge {
    // #[path] 相对「父模块目录」解析：bridge 是 lib.rs 的内联子模块，
    // 基准目录 account-bridge/src/bridge/，四级 ../ 回到主仓根。
    #[path = "../../../../MeetStar-Launcher.Accounts/bridge-rust/src/api.rs"]
    pub mod api;
    #[path = "../../../../MeetStar-Launcher.Accounts/bridge-rust/src/credentials.rs"]
    pub mod credentials;
    #[path = "../../../../MeetStar-Launcher.Accounts/bridge-rust/src/epic.rs"]
    pub mod epic;
    #[path = "../../../../MeetStar-Launcher.Accounts/bridge-rust/src/errors.rs"]
    pub mod errors;
    #[path = "../../../../MeetStar-Launcher.Accounts/bridge-rust/src/hawk.rs"]
    pub mod hawk;
    #[path = "../../../../MeetStar-Launcher.Accounts/bridge-rust/src/json.rs"]
    pub mod json;
    #[path = "../../../../MeetStar-Launcher.Accounts/bridge-rust/src/service.rs"]
    pub mod service;
    #[path = "../../../../MeetStar-Launcher.Accounts/bridge-rust/src/session_store.rs"]
    pub mod session_store;
    #[path = "../../../../MeetStar-Launcher.Accounts/bridge-rust/src/steam.rs"]
    pub mod steam;
}

// 子模块源码用 `crate::errors` / `crate::hawk` 等指回 crate 根（对应子模块 lib.rs
// 的 `pub mod errors;` 等），此处重导出使这些路径在本 crate 同样成立。
#[cfg(feature = "accounts")]
pub use bridge::{api, credentials, epic, errors, hawk, json, service, session_store, steam};

// 实机验证测试（#[ignore]，显式 --ignored 执行）
#[cfg(all(test, feature = "accounts", target_os = "windows"))]
#[path = "steam_real.rs"]
mod steam_real;

// ---------- 进程级共享状态 ----------
//
// 会话、资料缓存、Epic 授权进度都活在 `AccountService` 实例里，且 `signIn` 之后
// 的 `profile`/`bindings` 依赖同一实例的 `current`。每次调用新建实例会让登录态
// 立刻丢失（表现为「登录成功下一秒提示会话失效」）。因此 service 必须进程内单例。
//
// 运行时同样要单例：`epic.begin` 用 `tokio::spawn` 起后台轮询，一次性运行时的
// `block_on` 返回后运行时被销毁，后端任务随之取消，授权永远停在 pending。

/// 账户服务单例。数据目录只在首次调用时决定（宿主传的是固定的 %LOCALAPPDATA% 路径）。
#[cfg(feature = "accounts")]
pub fn service(data_directory: &str) -> &'static bridge::service::AccountService {
    static INSTANCE: std::sync::OnceLock<bridge::service::AccountService> = std::sync::OnceLock::new();
    INSTANCE.get_or_init(|| bridge::service::AccountService::new(data_directory))
}

/// 账户运行时单例：后台任务（Epic 轮询）要跨调用存活。
#[cfg(feature = "accounts")]
pub fn runtime() -> Result<&'static tokio::runtime::Runtime, String> {
    static INSTANCE: std::sync::OnceLock<tokio::runtime::Runtime> = std::sync::OnceLock::new();
    if let Some(existing) = INSTANCE.get() {
        return Ok(existing);
    }
    let created = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .map_err(|error| format!("ACCOUNT_UNAVAILABLE: 账户运行时启动失败：{error}"))?;
    // 并发首调时可能已被别人 set 成功，以先到者为准
    let _ = INSTANCE.set(created);
    Ok(INSTANCE.get().expect("OnceLock 在 set 之后必有值"))
}

/// 同步入口：给不能 await 的调用方（测试、非 async 命令）用。
/// 走共享运行时的 `block_on`，后台任务不随调用结束而销毁。
///
/// 宿主侧不要用它：同步命令在 Tauri 的主线程上执行，网络往返期间窗口会失去响应
/// （标题栏拖拽失效同理）。Tauri command 用 [`invoke`]。
pub fn invoke_sync(
    method: &str,
    payload: &serde_json::Value,
    data_directory: &str,
) -> Result<Option<serde_json::Value>, String> {
    #[cfg(feature = "accounts")]
    let result = match runtime() {
        Ok(rt) => std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            rt.block_on(invoke(method, payload, data_directory))
        }))
        .unwrap_or_else(|_| Err("ACCOUNT_UNAVAILABLE: 账户模块线程异常".into())),
        Err(error) => Err(error),
    };
    #[cfg(not(feature = "accounts"))]
    let result = {
        let _ = (method, payload, data_directory);
        Err("ACCOUNT_UNAVAILABLE: 当前构建未包含账户模块".to_string())
    };
    result
}

/// 异步分发（与 [`invoke_sync`] 同语义）。feature 关闭（或子模块缺席）时一律
/// `ACCOUNT_UNAVAILABLE`；打开时错误串形如
/// `ACCOUNT_INVALID_CREDENTIALS: 邮箱或密码不正确`，前端按冒号前的前缀分支。
pub async fn invoke(
    method: &str,
    payload: &serde_json::Value,
    data_directory: &str,
) -> Result<Option<serde_json::Value>, String> {
    #[cfg(feature = "accounts")]
    {
        // 单例：会话必须跨调用存活，否则 signIn 之后 profile 立刻报会话失效
        let module = service(data_directory);
        // AccountModule 在子模块 lib.rs（经 #[path] 引入的那份没被编译进来），
        // 这里直接编排 service：invoke 的分发表逻辑内联在装配壳里
        let outcome: Result<Option<serde_json::Value>, bridge::errors::AccountError> = match method {
            "state" => Ok(Some(module.state())),
            "signIn" => module.sign_in(payload).await.map(Some),
            "restore" => module.restore().await.map(|inner| inner.map(|value| Some(value)).flatten()),
            "signOut" => module.sign_out().map(|_| None),
            "profile" => module.profile().await.map(Some),
            "bindings" => module.bindings().await.map(Some),
            "platforms" => Ok(Some(module.platforms())),
            "steam.games" => Ok(Some(bridge::steam::find_paradox_games_payload())),
            "epic.begin" => module.epic_begin().await.map(Some),
            "epic.status" => Ok(Some(module.epic_status())),
            "epic.open" => { module.epic_open(); Ok(None) }
            "epic.cancel" => { module.epic_cancel(); Ok(None) }
            "bind" => module.bind(payload).await.map(|_| None),
            "unbind" => module.unbind(payload).await.map(|_| None),
            "register" => module.register(payload).await.map(|_| None),
            "newsletter.get" => module.newsletter_get().await.map(Some),
            "newsletter.set" => module.newsletter_set(payload).await.map(|_| None),
            "eula" => module.eula().await.map(Some),
            other => Err(bridge::errors::AccountError::new(
                bridge::errors::AccountErrorKind::InvalidParameter,
                format!("未知账户方法: {other}"),
            )),
        };
        outcome.map_err(|error| error.render())
    }
    #[cfg(not(feature = "accounts"))]
    {
        let _ = (method, payload, data_directory);
        Err("ACCOUNT_UNAVAILABLE: 当前构建未包含账户模块".into())
    }
}

/// 模块标识：feature 打开即视为账户模块随构建分发（子模块源码编译期包含，
/// feature 能打开就意味着子模块已检出）。
pub fn is_available() -> bool {
    cfg!(feature = "accounts")
}
