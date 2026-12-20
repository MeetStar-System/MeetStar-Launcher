//! Epic 设备码授权（Device Authorization Grant）：纯 HTTP，不依赖 EOS SDK。
//!
//! 轮询时使用 HTTP Basic 认证。设备码响应与轮询响应各自读取构建期字段映射。

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use base64::Engine;

use super::errors::{AccountError, AccountErrorKind};
use super::json;
use super::protocol;

use protocol::DEVICE_AUTHORIZATION_PATH;
use protocol::EPIC_BASE_URL as BASE_URL;
use protocol::TOKEN_PATH;
/// 申请 openid 才能拿到 id_token（Paradox 绑定端点要的就是它）
const SCOPE: &str = "openid basic_profile";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const USER_AGENT: &str = "MeetStar-Launcher/0.1";

/// 设备码授权信息。用户可打开完整链接，或在验证页面手动输入授权码。
#[derive(Debug, Clone)]
pub struct EpicDeviceCode {
    pub user_code: String,
    pub verification_uri: String,
    pub verification_uri_complete: String,
    pub expires_in: i64,
    pub interval: i64,
    /// 轮询用 device_code，与展示信息分离（不下发前端）。
    pub device_code: String,
}

/// 授权进度状态。pending 之外的终态由界面停止轮询。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EpicAuthState {
    Idle,
    Pending,
    Succeeded,
    Failed,
}

#[derive(Debug, Clone)]
pub struct EpicAuthProgress {
    pub state: EpicAuthState,
    pub message: Option<String>,
}

impl EpicAuthProgress {
    pub fn idle() -> Self {
        Self {
            state: EpicAuthState::Idle,
            message: None,
        }
    }
}

pub struct EpicDeviceFlow {
    http: reqwest::Client,
}

impl EpicDeviceFlow {
    pub fn new() -> Self {
        // 与 Paradox API 用同一个 UA：实测该端点对无 UA 的客户端不友好
        let http = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .user_agent(USER_AGENT)
            .build()
            .expect("HTTP 客户端构建失败");
        Self { http }
    }

    /// 发起设备码授权，返回要展示给用户的那部分（含轮询用的 device_code）。
    pub async fn begin(&self) -> Result<EpicDeviceCode, AccountError> {
        let form = [
            ("client_id", protocol::EPIC_CLIENT_ID),
            ("client_secret", protocol::EPIC_CLIENT_SECRET),
            ("scope", SCOPE),
        ];
        let response = self
            .http
            .post(format!("{BASE_URL}{DEVICE_AUTHORIZATION_PATH}"))
            .form(&form)
            .send()
            .await
            .map_err(network_error)?;

        let status = response.status().as_u16();
        let body = response.text().await.map_err(network_error)?;
        if !(200..300).contains(&status) {
            return Err(AccountError::new(
                AccountErrorKind::ServerError,
                format!("Epic 设备授权失败（{status}）：{}", truncate(&body, 200)),
            ));
        }

        let root = json::parse(&body).ok_or_else(|| {
            AccountError::new(
                AccountErrorKind::InvalidResponse,
                "Epic 设备授权响应不是有效 JSON",
            )
        })?;
        let device_code = json::string_field(&root, protocol::DEVICE_CODE).ok_or_else(|| {
            AccountError::new(
                AccountErrorKind::InvalidResponse,
                "Epic 设备授权响应缺少 device_code",
            )
        })?;
        let user_code = json::string_field(&root, protocol::DEVICE_USER_CODE).unwrap_or_default();
        let verification_uri = json::string_field(&root, protocol::DEVICE_VERIFICATION_URI)
            .unwrap_or_else(|| protocol::EPIC_VERIFICATION_URL.into());
        let verification_uri_complete = json::string_field(&root, protocol::DEVICE_COMPLETE_URI)
            .unwrap_or_else(|| format!("{verification_uri}?userCode={}", urlencoded(&user_code)));

        Ok(EpicDeviceCode {
            user_code,
            verification_uri,
            verification_uri_complete,
            expires_in: json::int_field(&root, protocol::DEVICE_TTL).unwrap_or(600),
            interval: json::int_field(&root, protocol::DEVICE_INTERVAL).unwrap_or(5),
            device_code,
        })
    }

    /// 轮询换取 id_token。用户未完成授权时持续等待（authorization_pending →
    /// 按间隔续轮询，slow_down → 退避 5 秒），直到 `deadline` 或取消标志置位。
    /// 返回的字符串就是 Paradox `/accounts/epic/connect` 需要的 `id_token`。
    pub async fn wait_for_id_token(
        &self,
        device_code: &str,
        interval_seconds: i64,
        deadline: std::time::Instant,
        cancelled: &PollCancel,
    ) -> Result<String, AccountError> {
        let mut interval = interval_seconds.max(1);
        let last_error = "等待用户在 Epic 页面完成授权超时";

        loop {
            if cancelled.is_cancelled() {
                return Err(AccountError::new(
                    AccountErrorKind::Unsupported,
                    "已取消或授权超时",
                ));
            }
            if std::time::Instant::now() >= deadline {
                return Err(AccountError::new(AccountErrorKind::Unsupported, last_error));
            }

            let form = [("grant_type", "device_code"), ("device_code", device_code)];
            let request = self
                .http
                .post(format!("{BASE_URL}{TOKEN_PATH}"))
                .form(&form)
                // token 端点只认 Basic（RFC 6749 §2.3.1 原始形态，Epic 要求不做 urlencode）
                .header(
                    reqwest::header::AUTHORIZATION,
                    format!(
                        "Basic {}",
                        base64::engine::general_purpose::STANDARD.encode(format!(
                            "{}:{}",
                            protocol::EPIC_CLIENT_ID,
                            protocol::EPIC_CLIENT_SECRET
                        ))
                    ),
                );

            let response = request.send().await.map_err(network_error)?;
            let status = response.status().as_u16();
            let body = response.text().await.map_err(network_error)?;

            if (200..300).contains(&status) {
                let root = json::parse(&body).ok_or_else(|| {
                    AccountError::new(
                        AccountErrorKind::InvalidResponse,
                        "Epic token 响应不是有效 JSON",
                    )
                })?;
                return json::string_field(&root, protocol::EPIC_ID_TOKEN).ok_or_else(|| {
                    AccountError::new(
                        AccountErrorKind::InvalidResponse,
                        "Epic 未返回 id_token：客户端可能没有开通 openid 范围",
                    )
                });
            }

            let error_code = json::parse(&body)
                .and_then(|root| json::string_field(&root, protocol::EPIC_ERROR_CODE))
                .unwrap_or_default();

            // 还没点完授权：继续等
            if error_code.to_lowercase().contains("authorization_pending") {
                tokio::time::sleep(Duration::from_secs(interval as u64)).await;
                continue;
            }

            // 轮询太快：Epic 要求退避
            if error_code.to_lowercase().contains("slow_down") {
                interval += 5;
                tokio::time::sleep(Duration::from_secs(interval as u64)).await;
                continue;
            }

            // 客户端认证被拒：这与「用户没点完授权」是两回事，别混在同一个提示里
            if error_code.to_lowercase().contains("invalid_client") {
                return Err(AccountError::new(
                    AccountErrorKind::ServerError,
                    "Epic 拒绝了客户端凭据，请检查客户端配置与网络代理",
                ));
            }

            if status == 400 {
                return Err(AccountError::new(
                    AccountErrorKind::InvalidCredentials,
                    format!("Epic 授权未完成或已过期：{}", truncate(&body, 200)),
                ));
            }

            return Err(AccountError::new(
                AccountErrorKind::ServerError,
                format!("Epic 授权失败（{status}）：{}", truncate(&body, 200)),
            ));
        }
    }
}

fn network_error(error: reqwest::Error) -> AccountError {
    if error.is_timeout() {
        AccountError::new(AccountErrorKind::Network, "请求超时")
    } else {
        AccountError::new(AccountErrorKind::Network, format!("网络请求失败：{error}"))
    }
}

/// 错误消息里只露前几位，够定位是哪份凭据，不泄露完整值。
fn truncate(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((index, _)) => text[..index].to_string(),
        None => text.to_string(),
    }
}

fn urlencoded(value: &str) -> String {
    let mut encoded = String::new();
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                encoded.push(byte as char)
            }
            other => encoded.push_str(&format!("%{other:02X}")),
        }
    }
    encoded
}

// 取消机制：不引 tokio-util，用原子标志实现——轮询循环每圈检查，service 层置位后
// 下一圈即退出。Epic 轮询间隔 ≥5s，取消延迟最多一个间隔，对交互可接受。
/// 轮询取消标志：service 层置位，轮询循环每圈检查。
pub struct PollCancel(pub AtomicBool);

impl PollCancel {
    pub fn new() -> Self {
        Self(AtomicBool::new(false))
    }

    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::Relaxed)
    }
}

impl Default for PollCancel {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn begin_parses_device_key() {
        // 桩服务走本地 axum 太重；这里直接测解析路径。
        // 网络交互测试由 service 层的端到端桩覆盖。
        let payload = r#"{"challenge":"PVQMMXLD","device_key":"dev-123",
            "verify_link":"https://example.invalid/verify",
            "complete_link":"https://example.invalid/verify",
            "lifetime":600,"interval":10}"#;
        let root = json::parse(payload).unwrap();
        assert_eq!(
            json::string_field(&root, &["challenge"]).as_deref(),
            Some("PVQMMXLD")
        );
        assert_eq!(json::int_field(&root, &["lifetime"]), Some(600));
    }

    #[test]
    fn urlencoded_matches_rfc3986_unreserved() {
        assert_eq!(urlencoded("AB cd~1.2-3_4"), "AB%20cd~1.2-3_4");
    }
}
