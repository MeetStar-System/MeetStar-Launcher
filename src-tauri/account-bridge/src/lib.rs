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

/// 分发一个 `account.*` 方法。`method` 不含 `account.` 前缀（前端传 `"signIn"`）。
/// 同步入口：内部起一次性单线程运行时驱动；每次调用新建 `AccountService`，
/// 会话状态由 service 内部管理（restore 走落盘存档续期，与进程生命周期解耦）。
///
/// feature 关闭（或子模块缺席）时一律 `ACCOUNT_UNAVAILABLE`；
/// 打开时错误串形如 `ACCOUNT_INVALID_CREDENTIALS: 邮箱或密码不正确`，
/// 前端按冒号前的前缀分支。
pub fn invoke_sync(
    method: &str,
    payload: &serde_json::Value,
    data_directory: &str,
) -> Result<Option<serde_json::Value>, String> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|error| format!("ACCOUNT_UNAVAILABLE: 账户运行时启动失败：{error}"))?
            .block_on(invoke(method, payload, data_directory))
    })) {
        Ok(result) => result,
        Err(_) => Err("ACCOUNT_UNAVAILABLE: 账户模块线程异常".into()),
    }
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
        let module = bridge::service::AccountService::new(data_directory);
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
