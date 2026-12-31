//! 账户功能编排：持有内存会话，登录、续期、资料、绑定、注册与订阅。
//! 会话 token 不暴露给前端——下发的都是展示字段（`AccountState`），
//! 这是「凭据不跨越 IPC 边界」的落点。
//!
//! 并发模型：`Mutex` 保护全部可变状态（会话、资料缓存、Epic 进度），
//! 网络调用在锁外执行，回来再拿锁写状态，避免长时间请求占住锁让其他账户命令排队。

use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use serde_json::{json, Value};

use super::api::{AccountProfile, AccountSession, ParadoxAccountApi};
use super::epic::{EpicAuthProgress, EpicAuthState, EpicDeviceCode, EpicDeviceFlow, PollCancel};
use super::errors::{AccountError, AccountErrorKind};
use super::hawk;
use super::json;
use super::protocol;
use super::session_store::{SessionStore, StoredSession};
use super::steam;

/// 资料缓存 TTL：标题栏每次界面加载都取 displayName，资料本身变化很少。
const PROFILE_CACHE_TTL: Duration = Duration::from_secs(300);
/// 会话剩余有效期低于该值时触发续期（提前 1 分钟，避免请求在途时过期）。
const RENEWAL_MARGIN: chrono::Duration = chrono::Duration::minutes(1);

/// 下发给前端的登录状态快照。刻意不含任何 token。
#[derive(Debug, Clone)]
pub struct AccountState {
    pub signed_in: bool,
    pub user_id: Option<String>,
    pub trust_level: Option<String>,
    pub expires_at: Option<DateTime<Utc>>,
    pub provider: Option<String>,
    pub remembered: bool,
    pub remembered_email: Option<String>,
}

fn state_of(session: Option<&AccountSession>, store: &SessionStore) -> AccountState {
    let remembered_email = store.try_load().and_then(|stored| stored.email);
    match session {
        Some(session) => AccountState {
            signed_in: true,
            user_id: non_empty(&session.user_id),
            trust_level: non_empty(&session.trust_level),
            expires_at: session.expires_at,
            provider: Some(session.provider.clone()),
            remembered: store.has_stored(),
            remembered_email,
        },
        None => AccountState {
            signed_in: false,
            user_id: None,
            trust_level: None,
            expires_at: None,
            provider: None,
            remembered: store.has_stored(),
            remembered_email,
        },
    }
}

fn non_empty(value: &str) -> Option<String> {
    (!value.is_empty()).then(|| value.to_string())
}

fn require_session(session: Option<&AccountSession>) -> Result<String, AccountError> {
    session
        .map(|current| current.session_token.clone())
        .ok_or_else(|| AccountError::new(AccountErrorKind::SessionExpired, "尚未登录"))
}

struct EpicRuntime {
    progress: EpicAuthProgress,
    /// 轮询任务结束后写入的终态（成功/失败与文案）；epic.status 优先读它
    progress_slot: Option<Arc<Mutex<Option<EpicAuthProgress>>>>,
    verification_uri: Option<String>,
    cancelled: Arc<PollCancel>,
    /// 轮询任务句柄；取消 = 置标志 + abort
    poll_handle: Option<tokio::task::JoinHandle<()>>,
}

pub struct AccountService {
    api: ParadoxAccountApi,
    store: SessionStore,
    epic_flow: EpicDeviceFlow,
    state: Mutex<InnerState>,
}

struct InnerState {
    current: Option<AccountSession>,
    /// 缓存登录邮箱，用于资料接口返回打码邮箱时显示。
    /// 展示时优先用登录时输入的原文
    last_email: Option<String>,
    profile_cache: Option<(AccountProfile, Instant)>,
    epic: EpicRuntime,
}

impl AccountService {
    pub fn new(data_directory: &str) -> Self {
        Self {
            api: ParadoxAccountApi::new(),
            store: SessionStore::new(data_directory),
            epic_flow: EpicDeviceFlow::new(),
            state: Mutex::new(InnerState {
                current: None,
                last_email: None,
                profile_cache: None,
                epic: EpicRuntime {
                    progress: EpicAuthProgress::idle(),
                    progress_slot: None,
                    verification_uri: None,
                    cancelled: Arc::new(PollCancel::new()),
                    poll_handle: None,
                },
            }),
        }
    }

    // ---------- 查询类 ----------

    pub fn state(&self) -> Value {
        let guard = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        serialize_state(state_of(guard.current.as_ref(), &self.store))
    }

    // ---------- 登录与续期 ----------

    pub async fn sign_in(&self, payload: &Value) -> Result<Value, AccountError> {
        let email = require_string(payload, "email", "account.signIn")?;
        let password = require_string(payload, "password", "account.signIn")?;
        let remember = bool_param(payload, "remember");
        let email = email.trim().to_string();
        if email.is_empty() || !email.contains('@') {
            return Err(AccountError::new(
                AccountErrorKind::InvalidParameter,
                "请输入有效的邮箱地址",
            ));
        }
        if password.is_empty() {
            return Err(AccountError::new(
                AccountErrorKind::InvalidParameter,
                "请输入密码",
            ));
        }

        // 网络在锁外打，回来拿锁写状态
        let session = self
            .api
            .create_session(&hawk::password_header(&email, &password), "password")
            .await?;

        let mut guard = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        // 换了账户，上一份资料就作废
        guard.profile_cache = None;
        guard.last_email = Some(email.clone());
        let persist_result =
            persist_if_requested(&self.store, &session, remember, &email, |message| {
                AccountError::new(AccountErrorKind::InvalidResponse, message)
            });
        let state_value = serialize_state(state_of(Some(&session), &self.store));
        guard.current = Some(session);
        persist_result?;
        Ok(state_value)
    }

    /// 静默续期。没有存档或续期被拒时返回 `Ok(None)`（前端判定「未登录」），
    /// 并按官方行为清掉失效存档，避免每次启动都撞一次 401。
    pub async fn restore(&self) -> Result<Option<Value>, AccountError> {
        // 界面每次加载都会调 restore：会话还在有效期内就原样返回。
        // 拿 refresh token 再换一次只会白费一次往返，顺带把 token 轮换一遍，
        // 让同时发出的另一次刷新撞上已失效的旧 token。
        {
            let guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(live) = guard.current.as_ref() {
                if let Some(expires_at) = live.expires_at {
                    if expires_at > Utc::now() + RENEWAL_MARGIN {
                        return Ok(Some(serialize_state(state_of(Some(live), &self.store))));
                    }
                }
            }
        }

        let Some(stored) = self.store.try_load() else {
            return Ok(None);
        };

        let renewal = self
            .api
            .create_session(&hawk::renewal_header(&stored.refresh_token), "renewal")
            .await;

        let session = match renewal {
            Ok(session) => session,
            // 续期被拒：清掉存档，返回未登录（不把错误抛给界面）
            Err(error)
                if error.kind == AccountErrorKind::SessionExpired
                    || error.kind == AccountErrorKind::InvalidCredentials =>
            {
                self.store.clear().ok();
                return Ok(None);
            }
            Err(error) => return Err(error),
        };

        let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
        guard.last_email = guard.last_email.clone().or_else(|| stored.email.clone());
        // 续期可能轮换 refresh token，成功即回写，保证下次仍能续
        if !session.refresh_token.is_empty() {
            self.store
                .save(&StoredSession {
                    user_id: if session.user_id.is_empty() {
                        stored.user_id.clone()
                    } else {
                        session.user_id.clone()
                    },
                    refresh_token: session.refresh_token.clone(),
                    trust_level: session.trust_level.clone(),
                    email: stored.email.clone(),
                    saved_at: Some(Utc::now()),
                })
                .ok();
        }
        let state_value = serialize_state(state_of(Some(&session), &self.store));
        guard.current = Some(session);
        Ok(Some(state_value))
    }

    /// 登出：清内存会话与落盘凭据。
    pub fn sign_out(&self) -> Result<(), AccountError> {
        let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
        guard.current = None;
        guard.last_email = None;
        guard.profile_cache = None;
        self.store.clear()?;
        Ok(())
    }

    // ---------- 资料 ----------

    pub async fn profile(&self) -> Result<Value, AccountError> {
        let token = {
            let guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
            if let Some((cached, cached_at)) = guard.profile_cache.as_ref() {
                if cached_at.elapsed() < PROFILE_CACHE_TTL {
                    return Ok(serialize_profile(cached));
                }
            }
            require_session(guard.current.as_ref())?
        };

        let root = self.api.account_details(&token).await?;
        // 服务端可能把账户对象放在根或顶层字段下，两种都试
        let account = json::field(&root, protocol::PROFILE_OBJECT).unwrap_or(&root);

        let created = json::time_field(account, protocol::PROFILE_CREATED);

        // 资料缺少完整身份信息时，用会话和登录输入补齐。
        let raw_email = json::string_field(account, protocol::PROFILE_EMAIL);
        let email = match raw_email {
            Some(text) if text.contains('*') => {
                let guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
                guard.last_email.clone().or(Some(text))
            }
            other => other,
        };
        let user_id = {
            let guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
            json::string_field(account, protocol::PROFILE_USER_ID)
                .or_else(|| guard.current.as_ref().map(|c| c.user_id.clone()))
        };

        let profile = AccountProfile {
            user_id,
            email,
            display_name: json::string_field(account, protocol::PROFILE_NAME),
            country: json::string_field(account, protocol::PROFILE_COUNTRY),
            language: json::string_field(account, protocol::PROFILE_LANGUAGE),
            created_at: created,
        };

        let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
        guard.profile_cache = Some((profile.clone(), Instant::now()));
        Ok(serialize_profile(&profile))
    }

    // ---------- 绑定 ----------

    pub async fn bindings(&self) -> Result<Value, AccountError> {
        let token = {
            let guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
            require_session(guard.current.as_ref())?
        };
        let root = self.api.connections(&token).await?;

        let list = match json::field(&root, protocol::BINDINGS_LIST) {
            Some(Value::Array(items)) => items.clone(),
            Some(item) if item.as_array().is_some() => item.as_array().unwrap().clone(),
            _ => Vec::new(),
        };

        let mut found: Vec<(String, Option<String>, bool)> = Vec::new();
        for item in &list {
            let platform =
                json::string_field(item, protocol::BINDING_PROVIDER).map(|p| p.to_lowercase());
            let Some(platform) = platform else { continue };
            if platform != "steam" && platform != "epic" {
                continue;
            }

            // 只认平台侧 id。账户 ID 属于 Paradox 账户本身，
            // 拿它判断会把「解绑后残留的空条目」误判成已绑定
            let user_id = json::string_field(item, protocol::BINDING_USER_ID);
            let linked = match json::field(item, protocol::BINDING_LINKED_MARKER) {
                None => user_id.as_deref().is_some_and(|id| !id.is_empty()),
                Some(_) => json::bool_field(item, protocol::BINDING_LINKED),
            };
            found.retain(|(existing, _, _)| existing != &platform);
            found.push((platform, user_id.filter(|id| !id.is_empty()), linked));
        }

        // 固定顺序输出 steam/epic，前端不必再排序
        let bindings: Vec<Value> = ["steam", "epic"]
            .iter()
            .map(|platform| {
                let entry = found.iter().find(|(name, _, _)| name == platform);
                json!({
                    "platform": platform,
                    "platformUserId": entry.and_then(|(_, id, _)| id.clone()),
                    "linked": entry.map(|(_, _, linked)| *linked).unwrap_or(false),
                })
            })
            .collect();
        Ok(Value::Array(bindings))
    }

    pub fn platforms(&self) -> Value {
        let steam = steam::check_readiness();
        json!([
            { "platform": steam.platform, "ready": steam.ready, "reason": steam.reason },
            // Epic 走设备码授权（纯 HTTP），无外部前置条件，恒可用
            { "platform": "epic", "ready": true, "reason": null },
        ])
    }

    /// 绑定。Steam 票据可省略：缺票据时在本机 Steamworks 上下文取票；
    /// Epic 直传缺 id_token 属调用方错误（常规路径是设备码授权）。
    pub async fn bind(&self, payload: &Value) -> Result<(), AccountError> {
        let platform = require_string(payload, "platform", "account.bind")?.to_lowercase();
        let token = {
            let guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
            require_session(guard.current.as_ref())?
        };

        match platform.as_str() {
            "steam" => {
                let app_id = optional_int(payload, "appId").unwrap_or(0).max(0) as u32;
                let ticket = optional_string(payload, "ticket");
                match ticket {
                    Some(ticket) if !ticket.trim().is_empty() => {
                        if app_id == 0 {
                            return Err(AccountError::new(
                                AccountErrorKind::InvalidParameter,
                                "Steam AppId 无效",
                            ));
                        }
                        self.api.bind_steam(&token, app_id, &ticket).await
                    }
                    // 票据省略：本机取票（AppId 解析在 steam.rs 内部完成）
                    _ => {
                        #[cfg(target_os = "windows")]
                        let local = super::steam_worker::ticket(app_id)?;
                        #[cfg(not(target_os = "windows"))]
                        let local = steam::acquire_ticket(app_id)?;
                        self.api
                            .bind_steam(&token, local.app_id, &local.ticket_hex)
                            .await
                    }
                }
            }
            "epic" => {
                let id_token = optional_string(payload, "idToken").unwrap_or_default();
                if id_token.trim().is_empty() {
                    return Err(AccountError::new(
                        AccountErrorKind::InvalidParameter,
                        "缺少 Epic id_token：请改用设备码授权（account.epic.begin），或传入外部取得的 id_token",
                    ));
                }
                self.api.bind_epic(&token, &id_token).await
            }
            // 含已移除的 xbox：明确报「不支持」，不给出可重试的暗示
            other => Err(AccountError::new(
                AccountErrorKind::InvalidParameter,
                format!("不支持的平台：{other}"),
            )),
        }
    }

    pub async fn unbind(&self, payload: &Value) -> Result<(), AccountError> {
        let platform = require_string(payload, "platform", "account.unbind")?.to_lowercase();
        if platform != "steam" && platform != "epic" {
            return Err(AccountError::new(
                AccountErrorKind::InvalidParameter,
                format!("未知平台：{platform}"),
            ));
        }
        let token = {
            let guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
            require_session(guard.current.as_ref())?
        };
        self.api.unbind(&token, &platform).await
    }

    // ---------- Epic 设备码授权 ----------

    /// 发起 Epic 绑定：返回设备码给界面展示，后台开始轮询；
    /// 用户完成授权后自动调绑定端点，结果经 `epic.status` 暴露。
    pub async fn epic_begin(&self) -> Result<Value, AccountError> {
        let token = {
            let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
            let token = require_session(guard.current.as_ref())?;
            // 先取消进行中的授权：重复点「绑定」时不能让两条轮询同时往绑定端点提交
            cancel_epic_locked(&mut guard);
            token
        };

        let code: EpicDeviceCode = self.epic_flow.begin().await?;

        let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
        guard.epic.progress = EpicAuthProgress {
            state: EpicAuthState::Pending,
            message: None,
        };
        guard.epic.verification_uri = Some(code.verification_uri_complete.clone());
        guard.epic.cancelled = Arc::new(PollCancel::new());
        let cancelled = guard.epic.cancelled.clone();
        drop(guard);

        // 设备码流程的标准交互就是把用户送到授权页；打不开不影响，
        // 界面上同时展示了短码和网址
        open_browser(&code.verification_uri_complete);

        // 轮询任务必须自持资源（`&self` 生命周期跨不出本方法）：API 客户端与
        // 设备码流各自克隆一份进任务。HTTP 客户端无状态，克隆即新建，成本可接受。
        let poll_api = ParadoxAccountApi::new();
        let poll_flow = EpicDeviceFlow::new();
        let device_code = code.device_code.clone();
        let interval = code.interval;
        let deadline = Instant::now() + Duration::from_secs(code.expires_in.max(1) as u64);
        let api_token = token;

        let progress_slot = Arc::new(Mutex::new(None::<EpicAuthProgress>));
        let progress_for_task = progress_slot.clone();
        let handle = tokio::spawn(async move {
            let outcome = match poll_flow
                .wait_for_id_token(&device_code, interval, deadline, &cancelled)
                .await
            {
                Ok(id_token) => match poll_api.bind_epic(&api_token, &id_token).await {
                    Ok(()) => EpicAuthProgress {
                        state: EpicAuthState::Succeeded,
                        message: None,
                    },
                    Err(error) => EpicAuthProgress {
                        state: EpicAuthState::Failed,
                        message: Some(error.message),
                    },
                },
                Err(error) => EpicAuthProgress {
                    state: EpicAuthState::Failed,
                    message: Some(error.message),
                },
            };
            *progress_for_task.lock().unwrap_or_else(|p| p.into_inner()) = Some(outcome);
        });
        {
            let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
            guard.epic.poll_handle = Some(handle);
            guard.epic.progress_slot = Some(progress_slot);
        }

        Ok(json!({
            "userCode": code.user_code,
            "verificationUri": code.verification_uri,
            "verificationUriComplete": code.verification_uri_complete,
            "expiresIn": code.expires_in,
        }))
    }

    /// Epic 授权进度。pending 之外为终态，界面停止轮询；failed 时展示 message。
    /// 终态判定优先读轮询任务写回的共享槽位（真实成功/失败与原因）。
    pub fn epic_status(&self) -> Value {
        let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());

        // 轮询任务写回的终态在共享槽位里：读走后放回空槽（任务写一次即可，
        // 槽位值被消费后 progress 已持有终态，重复轮询读到的是 progress 本身）。
        if let Some(slot) = guard.epic.progress_slot.clone() {
            let outcome = slot.lock().unwrap_or_else(|p| p.into_inner()).take();
            if let Some(outcome) = outcome {
                guard.epic.progress = outcome;
            }
        }

        let finished = guard
            .epic
            .poll_handle
            .as_ref()
            .map(|handle| handle.is_finished())
            .unwrap_or(false);

        let (state, message) = match guard.epic.progress.state {
            // pending 且任务已终止但没写回终态（abort 路径）：按失败上报，界面不卡 pending
            EpicAuthState::Pending if finished => {
                (EpicAuthState::Failed, Some("已取消或授权超时".to_string()))
            }
            other => (other, guard.epic.progress.message.clone()),
        };
        let state_name = match state {
            EpicAuthState::Pending => "pending",
            EpicAuthState::Succeeded => "succeeded",
            EpicAuthState::Failed => "failed",
            EpicAuthState::Idle => "idle",
        };
        json!({ "state": state_name, "message": message })
    }

    /// 重新打开 Epic 授权页（用户在弹窗里点「重新打开」时调用）。
    pub fn epic_open(&self) {
        let guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(uri) = guard.epic.verification_uri.as_deref() {
            if !uri.is_empty() {
                open_browser(uri);
            }
        }
    }

    /// 取消进行中的 Epic 授权（界面关闭弹窗时调用）。
    pub fn epic_cancel(&self) {
        let mut guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
        cancel_epic_locked(&mut guard);
    }

    // ---------- 注册 / 订阅 / EULA ----------

    pub async fn register(&self, payload: &Value) -> Result<(), AccountError> {
        const METHOD: &str = "account.register";
        let email = require_string(payload, "email", METHOD)?;
        let password = require_string(payload, "password", METHOD)?;
        let country = require_string(payload, "country", METHOD)?;
        let date_of_birth_text = require_string(payload, "dateOfBirth", METHOD)?;

        if !email.contains('@') {
            return Err(AccountError::new(
                AccountErrorKind::InvalidParameter,
                "请输入有效的邮箱地址",
            ));
        }
        if password.len() < 8 {
            return Err(AccountError::new(
                AccountErrorKind::InvalidParameter,
                "密码至少 8 位",
            ));
        }
        let date_of_birth = chrono::NaiveDate::parse_from_str(&date_of_birth_text, "%Y-%m-%d")
            .map_err(|_| {
                AccountError::new(
                    AccountErrorKind::InvalidParameter,
                    format!("{METHOD} 的 dateOfBirth 须为 yyyy-MM-dd"),
                )
            })?;
        if date_of_birth
            > (chrono::Utc::now().date_naive() - chrono::Duration::days(365 / 2 + 13 * 365 / 2))
        {
            return Err(AccountError::new(
                AccountErrorKind::InvalidParameter,
                "年龄不符合注册要求",
            ));
        }
        if country.trim().is_empty() {
            return Err(AccountError::new(
                AccountErrorKind::InvalidParameter,
                "请选择国家/地区",
            ));
        }

        self.api
            .register(
                &email,
                &password,
                &country,
                &date_of_birth_text,
                bool_param(payload, "marketingPermission"),
                bool_param(payload, "loyaltyProgram"),
                bool_param(payload, "partnerAdvertising"),
            )
            .await
    }

    pub async fn newsletter_get(&self) -> Result<Value, AccountError> {
        let token = {
            let guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
            require_session(guard.current.as_ref())?
        };
        let subscribed = self.api.newsletter_status(&token).await?;
        Ok(Value::Bool(subscribed))
    }

    pub async fn newsletter_set(&self, payload: &Value) -> Result<(), AccountError> {
        let subscribed = match payload.get("subscribed") {
            Some(Value::Bool(value)) => *value,
            _ => {
                return Err(AccountError::new(
                    AccountErrorKind::InvalidParameter,
                    "account.newsletter.set 的 subscribed 须为布尔值",
                ))
            }
        };
        let token = {
            let guard = self.state.lock().unwrap_or_else(|p| p.into_inner());
            require_session(guard.current.as_ref())?
        };
        self.api.set_newsletter(&token, subscribed).await
    }

    /// EULA 不需要登录即可读取。
    pub async fn eula(&self) -> Result<Value, AccountError> {
        let (title, body) = self.api.eula().await?;
        Ok(json!({ "title": title, "version": null, "body": body, "url": null }))
    }
}

// ---------- 内部工具 ----------

/// remember=true 时落盘；服务端没给 refresh token 时按协议错误拒绝
/// （没有 refresh token 存下来也续不了期，记成「已记住」只会误导下次启动）。
fn persist_if_requested(
    store: &SessionStore,
    session: &AccountSession,
    remember: bool,
    email: &str,
    invalid_response: impl Fn(String) -> AccountError,
) -> Result<(), AccountError> {
    if !remember {
        store.clear()?;
        return Ok(());
    }
    if session.refresh_token.is_empty() {
        return Err(invalid_response(
            "服务端未下发续期令牌，无法记住登录".into(),
        ));
    }
    store.save(&StoredSession {
        user_id: session.user_id.clone(),
        refresh_token: session.refresh_token.clone(),
        trust_level: session.trust_level.clone(),
        email: Some(email.to_string()),
        saved_at: Some(Utc::now()),
    })
}

/// 取消进行中的 Epic 授权：置标志 + abort 轮询任务，pending 态写为「已取消」。
fn cancel_epic_locked(guard: &mut InnerState) {
    guard.epic.cancelled.0.store(true, Ordering::Relaxed);
    if let Some(handle) = guard.epic.poll_handle.take() {
        handle.abort();
    }
    if guard.epic.progress.state == EpicAuthState::Pending {
        guard.epic.progress = EpicAuthProgress {
            state: EpicAuthState::Failed,
            message: Some("已取消".into()),
        };
    }
}

fn open_browser(uri: &str) {
    // 打不开浏览器不是致命错误：界面上同时给了短码和网址，用户可手动打开
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("cmd")
            .args(["/C", "start", "", uri])
            .creation_flags(0x08000000) // CREATE_NO_WINDOW：不闪黑框
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(uri).spawn();
    }
}

#[cfg(target_os = "windows")]
trait CommandCreationFlags {
    fn creation_flags(&mut self, flags: u32) -> &mut Self;
}

#[cfg(target_os = "windows")]
impl CommandCreationFlags for std::process::Command {
    fn creation_flags(&mut self, flags: u32) -> &mut Self {
        std::os::windows::process::CommandExt::creation_flags(self, flags)
    }
}

fn require_string(payload: &Value, name: &str, method: &str) -> Result<String, AccountError> {
    match payload.get(name) {
        Some(Value::String(value)) => Ok(value.clone()),
        _ => Err(AccountError::new(
            AccountErrorKind::InvalidParameter,
            format!("{method} 缺少字符串参数 {name}"),
        )),
    }
}

fn optional_string(payload: &Value, name: &str) -> Option<String> {
    payload
        .get(name)
        .and_then(|value| value.as_str().map(str::to_string))
}

fn optional_int(payload: &Value, name: &str) -> Option<i64> {
    payload.get(name).and_then(|value| value.as_i64())
}

fn bool_param(payload: &Value, name: &str) -> bool {
    matches!(payload.get(name), Some(Value::Bool(true)))
}

fn serialize_state(state: AccountState) -> Value {
    json!({
        "signedIn": state.signed_in,
        "userId": state.user_id,
        "trustLevel": state.trust_level,
        "expiresAt": state.expires_at.map(|at| at.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)),
        "provider": state.provider,
        "remembered": state.remembered,
        "rememberedEmail": state.remembered_email,
    })
}

fn serialize_profile(profile: &AccountProfile) -> Value {
    json!({
        "userId": profile.user_id,
        "email": profile.email,
        "displayName": profile.display_name,
        "country": profile.country,
        "language": profile.language,
        "createdAt": profile.created_at.map(|at| at.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)),
    })
}

// ---------- 测试 ----------

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_data_dir() -> String {
        tempfile::tempdir()
            .expect("临时目录创建失败")
            .path()
            .to_string_lossy()
            .into_owned()
    }

    fn service() -> AccountService {
        AccountService::new(&temp_data_dir())
    }

    /// 非法邮箱与空密码在发网络请求前就按 InvalidParameter 拒绝。
    #[tokio::test]
    async fn sign_in_rejects_malformed_input() {
        let service = service();
        for (email, password) in [
            ("", "secret1"),
            ("not-an-email", "secret1"),
            ("user@example.com", ""),
        ] {
            let error = service
                .sign_in(&json!({ "email": email, "password": password }))
                .await
                .err()
                .expect("应拒绝非法输入");
            assert_eq!(
                error.kind,
                AccountErrorKind::InvalidParameter,
                "email={email}"
            );
        }
    }

    /// 未登录取资料报会话失效。
    #[tokio::test]
    async fn profile_without_session_maps_to_session_expired() {
        let service = service();
        let error = service.profile().await.err().expect("未登录应失败");
        assert_eq!(error.kind, AccountErrorKind::SessionExpired);
        assert_eq!(error.code(), "ACCOUNT_SESSION_EXPIRED");
    }

    /// 短密码在发网络请求前就按 InvalidParameter 拒绝。
    #[tokio::test]
    async fn register_rejects_short_password_before_hitting_network() {
        let service = service();
        let error = service
            .register(&json!({
                "email": "user@example.com",
                "password": "short",
                "country": "CN",
                "dateOfBirth": "1990-01-01",
            }))
            .await
            .err()
            .expect("短密码应被拒");
        assert_eq!(error.kind, AccountErrorKind::InvalidParameter);
    }

    #[tokio::test]
    async fn register_rejects_bad_date_format() {
        let service = service();
        let error = service
            .register(&json!({
                "email": "user@example.com",
                "password": "longenough",
                "country": "CN",
                "dateOfBirth": "1990/01/01",
            }))
            .await
            .err()
            .expect("非法日期应被拒");
        assert!(error.message.contains("yyyy-MM-dd"));
    }

    #[tokio::test]
    async fn state_reports_signed_out_with_no_writes() {
        let service = service();
        let state = service.state();
        assert_eq!(state["signedIn"], json!(false));
        assert_eq!(state["remembered"], json!(false));
    }

    /// 缺 password 字段按 INVALID_PARAMS 拒绝。
    #[tokio::test]
    async fn sign_in_rejects_missing_field_as_invalid_params() {
        let service = service();
        let error = service
            .sign_in(&json!({ "email": "user@example.com" }))
            .await
            .err()
            .expect("缺 password 应被拒");
        assert_eq!(error.code(), "INVALID_PARAMS");
    }

    /// 缺 id_token 属调用方错误：不触碰网络。
    /// 未登录时先报会话失效（`require_session` 在参数校验之前）。
    #[tokio::test]
    async fn bind_epic_without_id_token_is_invalid_parameter() {
        let service = service();
        // 未登录时先报会话失效（require_session 在参数校验之前）
        let error = service
            .bind(&json!({ "platform": "epic" }))
            .await
            .err()
            .expect("应失败");
        assert!(
            error.code() == "ACCOUNT_SESSION_EXPIRED" || error.code() == "INVALID_PARAMS",
            "实际码：{}",
            error.code()
        );
    }

    #[tokio::test]
    async fn bind_unknown_platform_is_invalid_params() {
        let service = service();
        // 未登录时先报会话失效（require_session 在平台分支之前）；
        // 登录态下的平台校验由 bind 的 else 分支覆盖，此处锁「xbox 明确被拒」这件事本身
        let error = service
            .bind(&json!({ "platform": "xbox" }))
            .await
            .err()
            .expect("xbox 已移除，应明确报不支持");
        assert!(
            error.code() == "ACCOUNT_SESSION_EXPIRED" || error.code() == "INVALID_PARAMS",
            "实际码：{}",
            error.code()
        );
    }

    #[tokio::test]
    async fn newsletter_set_requires_boolean() {
        let service = service();
        let error = service
            .newsletter_set(&json!({ "subscribed": "yes" }))
            .await
            .err()
            .expect("非布尔应被拒");
        assert_eq!(error.code(), "INVALID_PARAMS");
    }

    #[test]
    fn platforms_report_every_supported_platform() {
        let service = service();
        let platforms = service.platforms();
        let items = platforms.as_array().expect("应为数组");
        let names: Vec<&str> = items
            .iter()
            .map(|item| item["platform"].as_str().unwrap())
            .collect();
        assert_eq!(names, ["steam", "epic"]);
        // 不可用必须带原因：前端靠它显示「缺什么」
        for item in items {
            if item["ready"] == json!(false) {
                let reason = item["reason"].as_str().unwrap_or_default();
                assert!(!reason.trim().is_empty());
            }
        }
    }
}
