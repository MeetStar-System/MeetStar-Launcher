//! 账户错误分类与稳定 IPC 错误码。
//!
//! 码值是 IPC 契约（前端 `ipc.ts` 的 `IpcErrorCode`），只增不改；
//! 前端按 `CODE: 文案` 的冒号前缀分支，不依赖文案。

use std::fmt;

/// 业务错误分类。管理者是 [`AccountError::code`]，新增分类必须同时给出稳定码。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccountErrorKind {
    InvalidCredentials,
    SessionExpired,
    Network,
    ServerError,
    InvalidResponse,
    StorageFailure,
    InvalidParameter,
    Unsupported,
    // 保留前端已登记的错误码。现有响应分类未单独返回此项。
    #[allow(dead_code)]
    VerificationRequired,
}

/// 账户操作的统一错误：分类 + 文案 + 可选 HTTP 状态码。
#[derive(Debug, Clone)]
pub struct AccountError {
    pub kind: AccountErrorKind,
    pub message: String,
    pub http_status: Option<u16>,
}

impl AccountError {
    pub fn new(kind: AccountErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            http_status: None,
        }
    }

    pub fn with_status(
        kind: AccountErrorKind,
        message: impl Into<String>,
        http_status: u16,
    ) -> Self {
        Self {
            kind,
            message: message.into(),
            http_status: Some(http_status),
        }
    }

    /// 分类 → 稳定 IPC 错误码。ServerError / InvalidResponse 对界面都是
    /// 「服务端没给对的答复」，同映射 ACCOUNT_SERVER。
    pub fn code(&self) -> &'static str {
        match self.kind {
            AccountErrorKind::InvalidCredentials => "ACCOUNT_INVALID_CREDENTIALS",
            AccountErrorKind::SessionExpired => "ACCOUNT_SESSION_EXPIRED",
            AccountErrorKind::Network => "ACCOUNT_NETWORK",
            AccountErrorKind::StorageFailure => "ACCOUNT_STORAGE",
            AccountErrorKind::Unsupported => "ACCOUNT_UNSUPPORTED",
            AccountErrorKind::VerificationRequired => "ACCOUNT_VERIFICATION_REQUIRED",
            AccountErrorKind::InvalidParameter => "INVALID_PARAMS",
            AccountErrorKind::ServerError | AccountErrorKind::InvalidResponse => "ACCOUNT_SERVER",
        }
    }

    /// 宿主 error 串：`CODE: 文案`。前端剥前缀分支。
    pub fn render(&self) -> String {
        format!("{}: {}", self.code(), self.message)
    }
}

impl fmt::Display for AccountError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.render())
    }
}

impl std::error::Error for AccountError {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_are_stable() {
        let cases: &[(AccountErrorKind, &str)] = &[
            (
                AccountErrorKind::InvalidCredentials,
                "ACCOUNT_INVALID_CREDENTIALS",
            ),
            (AccountErrorKind::SessionExpired, "ACCOUNT_SESSION_EXPIRED"),
            (AccountErrorKind::Network, "ACCOUNT_NETWORK"),
            (AccountErrorKind::StorageFailure, "ACCOUNT_STORAGE"),
            (AccountErrorKind::Unsupported, "ACCOUNT_UNSUPPORTED"),
            (
                AccountErrorKind::VerificationRequired,
                "ACCOUNT_VERIFICATION_REQUIRED",
            ),
            (AccountErrorKind::InvalidParameter, "INVALID_PARAMS"),
            (AccountErrorKind::ServerError, "ACCOUNT_SERVER"),
            (AccountErrorKind::InvalidResponse, "ACCOUNT_SERVER"),
        ];
        for (kind, expected) in cases {
            let error = AccountError::new(*kind, "x");
            assert_eq!(error.code(), *expected);
        }
    }

    #[test]
    fn render_prefixes_code() {
        let error = AccountError::new(AccountErrorKind::InvalidCredentials, "邮箱或密码不正确");
        assert_eq!(
            error.render(),
            "ACCOUNT_INVALID_CREDENTIALS: 邮箱或密码不正确"
        );
    }
}
