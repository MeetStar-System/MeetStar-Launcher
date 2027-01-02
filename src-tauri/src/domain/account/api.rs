//! Paradox 账户 REST 客户端：请求构造与状态码到错误分类的映射，
//! 不持有业务状态（会话由 `service.rs` 管理）。
//!
//! - Authorization 头是 JSON 文本（Hawk 五形态），原样发送
//!   （reqwest 的 `header` 对合法 token 值不做改写）
//! - 非成功状态按调用语义翻译（`send` 的 match）：401/403 在登录请求记
//!   InvalidCredentials、其余记 SessionExpired；400/422 → InvalidParameter、
//!   429 与 5xx → ServerError

use std::time::Duration;

use chrono::{DateTime, Utc};
use serde_json::Value;

use super::errors::{AccountError, AccountErrorKind};
use super::hawk;
use super::json;
use super::protocol;

use protocol::ACCOUNT_DETAILS_PATH;
use protocol::API_BASE_URL;
use protocol::CONNECTIONS_PATH;
use protocol::EPIC_CONNECT_PATH;
use protocol::EPIC_DISCONNECT_PATH;
use protocol::EULA_PATH;
use protocol::NEWSLETTER_STATUS_PATH;
use protocol::NEWSLETTER_SUBSCRIBE_PATH;
use protocol::REGISTER_PATH;
use protocol::SESSION_PATH;
use protocol::STEAM_CONNECT_PATH;
use protocol::STEAM_DISCONNECT_PATH;
const EPIC_ACCEPT_VERSION: &str = "2";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const USER_AGENT: &str = "MeetStar-Launcher/0.1";

/// 一次会话。只在内存与加密文件里流转，token 不进日志、不下发前端。
#[derive(Debug, Clone)]
pub struct AccountSession {
    pub user_id: String,
    pub session_token: String,
    pub refresh_token: String,
    pub trust_level: String,
    pub expires_at: Option<DateTime<Utc>>,
    pub provider: String,
}

/// 账户资料。原始响应保留在库内供扩展字段，不下发前端。
#[derive(Debug, Clone)]
pub struct AccountProfile {
    pub user_id: Option<String>,
    pub email: Option<String>,
    pub display_name: Option<String>,
    pub country: Option<String>,
    pub language: Option<String>,
    pub created_at: Option<DateTime<Utc>>,
}

pub struct ParadoxAccountApi {
    http: reqwest::Client,
}

impl ParadoxAccountApi {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .user_agent(USER_AGENT)
            .build()
            .expect("HTTP 客户端构建失败（TLS 后端初始化问题）");
        Self { http }
    }

    /// 创建或续期会话。`authorization_json` 是 Hawk 头原文，成功即凭据有效。
    pub async fn create_session(
        &self,
        authorization_json: &str,
        provider: &str,
    ) -> Result<AccountSession, AccountError> {
        let body = self
            .send(
                reqwest::Method::PUT,
                SESSION_PATH,
                Some(authorization_json),
                None,
                None,
                true,
            )
            .await?;

        let root = json::parse(&body).ok_or_else(|| protocol("会话响应不是有效 JSON"))?;
        let session = json::field(&root, protocol::SESSION_OBJECT)
            .ok_or_else(|| protocol("会话响应缺少 session 字段"))?;

        let session_token = json::string_field(session, protocol::SESSION_TOKEN)
            .ok_or_else(|| protocol("会话响应缺少 token"))?;
        let user_id = json::string_field(session, protocol::SESSION_USER_ID).unwrap_or_default();
        let refresh_token =
            json::string_field(session, protocol::SESSION_REFRESH_TOKEN).unwrap_or_default();
        let trust_level = json::field(session, protocol::SESSION_TRUST)
            .and_then(|level| json::string_field(level, protocol::SESSION_TRUST_NAME))
            .unwrap_or_default();

        // 服务端通常下发相对秒数 expires_in 或绝对时刻，两者都容忍
        let expires_at = json::int_field(session, protocol::SESSION_TTL)
            .filter(|&seconds| seconds > 0)
            .map(|seconds| Utc::now() + chrono::Duration::seconds(seconds))
            .or_else(|| json::time_field(session, protocol::SESSION_EXPIRY));

        Ok(AccountSession {
            user_id,
            session_token,
            refresh_token,
            trust_level,
            expires_at,
            provider: provider.to_string(),
        })
    }

    pub async fn account_details(&self, session_token: &str) -> Result<Value, AccountError> {
        let body = self
            .send(
                reqwest::Method::GET,
                ACCOUNT_DETAILS_PATH,
                Some(&hawk::session_header(session_token)),
                None,
                None,
                false,
            )
            .await?;
        json::parse(&body).ok_or_else(|| protocol("账户资料响应不是有效 JSON"))
    }

    pub async fn connections(&self, session_token: &str) -> Result<Value, AccountError> {
        let body = self
            .send(
                reqwest::Method::GET,
                CONNECTIONS_PATH,
                Some(&hawk::session_header(session_token)),
                None,
                None,
                false,
            )
            .await?;
        json::parse(&body).ok_or_else(|| protocol("绑定列表响应不是有效 JSON"))
    }

    pub async fn bind_steam(
        &self,
        session_token: &str,
        app_id: u32,
        ticket: &str,
    ) -> Result<(), AccountError> {
        let payload = serde_json::json!({ "appId": app_id, "ticket": ticket });
        self.send(
            reqwest::Method::PUT,
            STEAM_CONNECT_PATH,
            Some(&hawk::session_header(session_token)),
            Some(&payload),
            None,
            false,
        )
        .await?;
        Ok(())
    }

    pub async fn bind_epic(&self, session_token: &str, id_token: &str) -> Result<(), AccountError> {
        let payload = serde_json::json!({ "id_token": id_token });
        self.send(
            reqwest::Method::PUT,
            EPIC_CONNECT_PATH,
            Some(&hawk::session_header(session_token)),
            Some(&payload),
            Some(("X-Accept-Version", EPIC_ACCEPT_VERSION)),
            false,
        )
        .await?;
        Ok(())
    }

    pub async fn unbind(&self, session_token: &str, platform: &str) -> Result<(), AccountError> {
        let path = match platform {
            "steam" => STEAM_DISCONNECT_PATH,
            "epic" => EPIC_DISCONNECT_PATH,
            other => {
                return Err(AccountError::new(
                    AccountErrorKind::Unsupported,
                    format!("不支持的平台：{other}"),
                ))
            }
        };
        let extra = (platform == "epic").then_some(("X-Accept-Version", EPIC_ACCEPT_VERSION));
        self.send(
            reqwest::Method::PUT,
            path,
            Some(&hawk::session_header(session_token)),
            None,
            extra,
            false,
        )
        .await?;
        Ok(())
    }

    /// 注册。成功通常返回 201 与账户对象，此处不解析，由界面引导用户登录。
    pub async fn register(
        &self,
        email: &str,
        password: &str,
        country: &str,
        date_of_birth: &str,
        marketing_permission: bool,
        loyalty_program: bool,
        partner_advertising: bool,
    ) -> Result<(), AccountError> {
        let payload = serde_json::json!({
            "email": email,
            "password": password,
            "sourceService": "launcher-v2",
            "details": {
                "country": country,
                "dateOfBirth": date_of_birth,
            },
            "options": {
                "marketingPermission": marketing_permission,
                "loyaltyProgram": loyalty_program,
                "partnerAdvertisingEnabled": partner_advertising,
            },
        });

        let result = self
            .send(
                reqwest::Method::POST,
                REGISTER_PATH,
                None,
                Some(&payload),
                None,
                false,
            )
            .await;
        match result {
            Ok(_) => Ok(()),
            // 409 冲突 = 邮箱已注册；对界面是参数问题，引导换邮箱
            Err(error) if error.http_status == Some(409) => Err(AccountError::new(
                AccountErrorKind::InvalidParameter,
                "该邮箱已注册",
            )),
            Err(error) => Err(error),
        }
    }

    pub async fn newsletter_status(&self, session_token: &str) -> Result<bool, AccountError> {
        let body = self
            .send(
                reqwest::Method::GET,
                NEWSLETTER_STATUS_PATH,
                Some(&hawk::session_header(session_token)),
                None,
                None,
                false,
            )
            .await?;
        let root = json::parse(&body).unwrap_or(Value::Null);
        Ok(json::bool_field(&root, protocol::NEWSLETTER_SUBSCRIBED)
            || json::field(&root, protocol::NEWSLETTER_STATUS)
                .map(|status| {
                    json::string_field(status, protocol::NEWSLETTER_STATUS_VALUE).as_deref()
                        == Some("subscribed")
                })
                .unwrap_or(false))
    }

    pub async fn set_newsletter(
        &self,
        session_token: &str,
        subscribed: bool,
    ) -> Result<(), AccountError> {
        let payload = serde_json::json!({ "subscribed": subscribed });
        self.send(
            reqwest::Method::POST,
            NEWSLETTER_SUBSCRIBE_PATH,
            Some(&hawk::session_header(session_token)),
            Some(&payload),
            None,
            false,
        )
        .await?;
        Ok(())
    }

    /// 返回 EULA 正文或链接。响应缺少对应字段时返回空值。
    /// 正文在数组元素的 text 里；标题用界面的固定文案，不取载荷里的 slug。
    pub async fn eula(&self) -> Result<(Option<String>, Option<String>), AccountError> {
        let body = self
            .send(reqwest::Method::GET, EULA_PATH, None, None, None, false)
            .await?;
        let root = json::parse(&body).unwrap_or(Value::Null);

        let document = match json::field(&root, protocol::EULA_DOCUMENTS) {
            Some(documents) => {
                find_eula(documents, protocol::EULA_DOCUMENT_TYPE).unwrap_or(&Value::Null)
            }
            None => &root,
        };

        Ok((
            // Title / Version 恒为 null：界面给固定标题，正文自带一级标题，再填一次会重复
            None,
            json::string_field(document, protocol::EULA_BODY)
                .or_else(|| json::string_field(document, protocol::EULA_LINK)),
        ))
    }

    async fn send(
        &self,
        method: reqwest::Method,
        path: &str,
        authorization_json: Option<&str>,
        payload: Option<&Value>,
        extra_header: Option<(&str, &str)>,
        treat_unauthorized_as_credentials: bool,
    ) -> Result<String, AccountError> {
        let url = format!("{API_BASE_URL}{path}");
        let mut request = self.http.request(method, &url);
        if let Some(header) = authorization_json {
            // 非标准 Bearer：整段是 JSON 文本，服务端按其中的键判断凭据类型
            request = request.header(reqwest::header::AUTHORIZATION, header);
        }
        if let Some((name, value)) = extra_header {
            request = request.header(name, value);
        }
        if let Some(payload) = payload {
            request = request.json(payload);
        }

        let response = request.send().await.map_err(|error| {
            if error.is_timeout() {
                AccountError::new(AccountErrorKind::Network, "请求超时")
            } else if error.is_connect() {
                AccountError::new(AccountErrorKind::Network, format!("网络请求失败：{error}"))
            } else {
                AccountError::new(AccountErrorKind::Network, format!("网络请求失败：{error}"))
            }
        })?;

        let status = response.status().as_u16();
        let text = response.text().await.map_err(|error| {
            AccountError::new(AccountErrorKind::Network, format!("读取响应失败：{error}"))
        })?;

        if (200..300).contains(&status) {
            return Ok(text);
        }

        let detail = truncate(&text, 300);
        Err(match status {
            401 | 403 if treat_unauthorized_as_credentials => AccountError::with_status(
                AccountErrorKind::InvalidCredentials,
                "邮箱或密码不正确",
                status,
            ),
            401 | 403 => AccountError::with_status(
                AccountErrorKind::SessionExpired,
                "会话已失效，请重新登录",
                status,
            ),
            400 | 422 => AccountError::with_status(
                AccountErrorKind::InvalidParameter,
                format!("请求被拒绝：{detail}"),
                status,
            ),
            429 => AccountError::with_status(
                AccountErrorKind::ServerError,
                "请求过于频繁，请稍后再试",
                status,
            ),
            409 => AccountError::with_status(
                AccountErrorKind::ServerError,
                format!("资源冲突：{detail}"),
                status,
            ),
            status if status >= 500 => AccountError::with_status(
                AccountErrorKind::ServerError,
                format!("服务端错误（{status}）：{detail}"),
                status,
            ),
            status => AccountError::with_status(
                AccountErrorKind::ServerError,
                format!("请求失败（{status}）：{detail}"),
                status,
            ),
        })
    }
}

fn protocol(message: &str) -> AccountError {
    AccountError::new(AccountErrorKind::InvalidResponse, message)
}

fn truncate(text: &str, max: usize) -> &str {
    match text.char_indices().nth(max) {
        Some((index, _)) => &text[..index],
        None => text,
    }
}

// 同一列表还可能包含隐私政策，缺少用户协议时让界面提示重试。
fn find_eula<'a>(documents: &'a Value, type_key: &[&str]) -> Option<&'a Value> {
    documents
        .as_array()?
        .iter()
        .find(|entry| json::string_field(entry, type_key).as_deref() == Some("eula"))
}

#[cfg(test)]
mod tests {
    use super::find_eula;
    use serde_json::json;

    #[test]
    fn selects_only_the_platform_agreement() {
        let documents = json!([{"kind":"privacy"},{"kind":"eula"}]);
        assert_eq!(find_eula(&documents, &["kind"]), Some(&documents[1]));
        assert!(find_eula(&json!([{"kind":"privacy"}]), &["kind"]).is_none());
        assert!(find_eula(&json!([]), &["kind"]).is_none());
    }
}
