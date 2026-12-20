//! 会话持久化：rememberMe 的 refresh token 属长期凭据，加密后再落盘，明文不落地。
//!
//! Windows 用 DPAPI（当前用户作用域，`CryptProtectData`），落盘路径
//! `<dataDirectory>/account/session.dat`：文件缺失、损坏或属于其他用户时
//! 按「没有存档」返回 None，避免反复报错。
//! macOS 上 DPAPI 无对应物：本阶段返回 `ACCOUNT_STORAGE` 并说明原因，
//! rememberMe 在 macOS 上按不可用降级（登录本身可用，只是不落盘）。

use std::fs;
use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use serde::Deserialize;

use super::errors::{AccountError, AccountErrorKind};

/// 落盘内容：只保留续期所需的 refresh token 与回填用的邮箱。
#[derive(Debug, Clone)]
pub struct StoredSession {
    pub user_id: String,
    pub refresh_token: String,
    pub trust_level: String,
    pub email: Option<String>,
    pub saved_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
struct StoredSessionFile {
    #[serde(default)]
    #[serde(rename = "userId")]
    user_id: String,
    #[serde(default)]
    #[serde(rename = "refreshToken")]
    refresh_token: String,
    #[serde(default)]
    #[serde(rename = "trustLevel")]
    trust_level: String,
    #[serde(default)]
    email: Option<String>,
    #[serde(default)]
    #[serde(rename = "savedAt")]
    saved_at: Option<String>,
}

pub struct SessionStore {
    path: PathBuf,
}

impl SessionStore {
    pub fn new(data_directory: &str) -> Self {
        Self {
            path: Path::new(data_directory)
                .join("account")
                .join("session.dat"),
        }
    }

    pub fn has_stored(&self) -> bool {
        self.path.exists()
    }

    /// 读取并解密；文件缺失、损坏或无法解密时返回 None。
    /// 换机/换用户后 DPAPI 解不开属于预期形态，按没有存档处理。
    pub fn try_load(&self) -> Option<StoredSession> {
        let protected = fs::read(&self.path).ok()?;
        let plain = dpapi_unprotect(&protected)?;
        let root: Value = serde_json::from_slice(&plain).ok()?;
        let file: StoredSessionFile = serde_json::from_value(root.clone()).ok()?;

        let refresh_token = super::json::string_field(&root, &["refreshToken"])
            .or_else(|| (!file.refresh_token.is_empty()).then_some(file.refresh_token))?;
        if refresh_token.is_empty() {
            return None;
        }

        Some(StoredSession {
            user_id: file.user_id,
            refresh_token,
            trust_level: file.trust_level,
            email: file.email,
            saved_at: file
                .saved_at
                .and_then(|raw| DateTime::parse_from_rfc3339(&raw).ok())
                .map(|parsed| parsed.with_timezone(&Utc)),
        })
    }

    /// 加密落盘。写失败向上抛：界面要能告出「没记住登录」而不是静默丢失。
    pub fn save(&self, session: &StoredSession) -> Result<(), AccountError> {
        let payload = serde_json::json!({
            "userId": session.user_id,
            "refreshToken": session.refresh_token,
            "trustLevel": session.trust_level,
            "email": session.email,
            "savedAt": session
                .saved_at
                .unwrap_or_else(Utc::now)
                .to_rfc3339(),
        });
        let plain = serde_json::to_vec(&payload).map_err(|error| {
            AccountError::new(AccountErrorKind::StorageFailure, error.to_string())
        })?;
        let protected = dpapi_protect(&plain)?;

        if let Some(directory) = self.path.parent() {
            fs::create_dir_all(directory).map_err(|error| {
                AccountError::new(
                    AccountErrorKind::StorageFailure,
                    format!("保存登录状态失败：{error}"),
                )
            })?;
        }
        fs::write(&self.path, protected).map_err(|error| {
            AccountError::new(
                AccountErrorKind::StorageFailure,
                format!("保存登录状态失败：{error}"),
            )
        })
    }

    /// 清除落盘凭据。文件不存在时按成功处理（登出语义）。
    pub fn clear(&self) -> Result<(), AccountError> {
        if !self.path.exists() {
            return Ok(());
        }
        fs::remove_file(&self.path).map_err(|error| {
            AccountError::new(
                AccountErrorKind::StorageFailure,
                format!("清除登录状态失败：{error}"),
            )
        })
    }
}

use serde_json::Value;

// ---------- DPAPI（Windows）/ 占位（其他平台） ----------

#[cfg(target_os = "windows")]
mod dpapi {
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN,
    };

    // windows-sys 0.59 的 CryptProtectData 入参是 CRYPT_INTEGER_BLOB；CRYPTOAPI_BLOB
    // 兼容别名在部分版本里缺失，统一用其类型别名声明，字段布局与 SDK 一致。
    use windows_sys::Win32::Security::Cryptography::CRYPT_INTEGER_BLOB;
    type CryptBlob = CRYPT_INTEGER_BLOB;

    /// 当前用户作用域加密。失败返回 None（调用方按「没有存档」或 STORAGE 处理）。
    pub fn protect(plain: &[u8]) -> Option<Vec<u8>> {
        blob_transform(plain, |input, output| unsafe {
            CryptProtectData(
                input,
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                output,
            )
        })
    }

    /// 当前用户作用域解密；换机/换用户后解不开返回 None。
    pub fn unprotect(protected: &[u8]) -> Option<Vec<u8>> {
        blob_transform(protected, |input, output| unsafe {
            CryptUnprotectData(
                input,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                output,
            )
        })
    }

    fn blob_transform(
        input: &[u8],
        transform: impl Fn(*const CryptBlob, *mut CryptBlob) -> i32,
    ) -> Option<Vec<u8>> {
        let input_blob = CryptBlob {
            cbData: input.len() as u32,
            pbData: input.as_ptr() as *mut u8,
        };
        let mut output_blob = CryptBlob {
            cbData: 0,
            pbData: std::ptr::null_mut(),
        };
        let ok = transform(&input_blob, &mut output_blob);
        if ok == 0 {
            return None;
        }
        let bytes =
            unsafe { std::slice::from_raw_parts(output_blob.pbData, output_blob.cbData as usize) };
        let result = bytes.to_vec();
        unsafe { LocalFree(output_blob.pbData as _) };
        Some(result)
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(hmem: *mut core::ffi::c_void) -> *mut core::ffi::c_void;
    }
}

#[cfg(target_os = "windows")]
fn dpapi_protect(plain: &[u8]) -> Result<Vec<u8>, AccountError> {
    dpapi::protect(plain)
        .ok_or_else(|| AccountError::new(AccountErrorKind::StorageFailure, "DPAPI 加密失败"))
}

#[cfg(target_os = "windows")]
fn dpapi_unprotect(protected: &[u8]) -> Option<Vec<u8>> {
    dpapi::unprotect(protected)
}

#[cfg(not(target_os = "windows"))]
fn dpapi_protect(_plain: &[u8]) -> Result<Vec<u8>, AccountError> {
    Err(AccountError::new(
        AccountErrorKind::StorageFailure,
        "当前平台暂无会话加密存储（macOS Keychain 支持待接入），记住登录不可用",
    ))
}

#[cfg(not(target_os = "windows"))]
fn dpapi_unprotect(_protected: &[u8]) -> Option<Vec<u8>> {
    None
}

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::*;

    fn temp_directory() -> tempfile::TempDir {
        tempfile::tempdir().expect("临时目录创建失败")
    }

    fn stored_session() -> StoredSession {
        StoredSession {
            user_id: "uid-1".into(),
            refresh_token: "refresh-1".into(),
            trust_level: "trusted".into(),
            email: Some("user@example.com".into()),
            saved_at: Some(Utc::now()),
        }
    }

    /// 落盘 → 读回 → 清除一轮：读回的值与写入一致，`session.dat` 里不出现明文 token。
    #[test]
    fn save_load_clear_round_trips_through_dpapi() {
        let directory = temp_directory();
        let store = SessionStore::new(directory.path().to_str().unwrap());

        assert!(!store.has_stored());
        assert!(store.try_load().is_none());

        store.save(&stored_session()).expect("保存应成功");

        assert!(store.has_stored());
        let loaded = store.try_load().expect("读取应成功");
        assert_eq!(loaded.user_id, "uid-1");
        assert_eq!(loaded.refresh_token, "refresh-1");
        assert_eq!(loaded.email.as_deref(), Some("user@example.com"));

        // 落盘内容必须是密文，不能出现明文 token
        let raw = fs::read(&store.path).expect("读回原始字节");
        let raw_text = String::from_utf8_lossy(&raw).into_owned();
        assert!(
            !raw_text.contains("refresh-1"),
            "session.dat 出现明文 token，DPAPI 未生效"
        );

        store.clear().expect("清除应成功");
        assert!(!store.has_stored());
    }

    #[test]
    fn hostile_refresh_token_value_is_not_stored_in_plaintext() {
        // token 文案本身含「refresh-1」以外的敏感词时同样不得明文出现
        let directory = temp_directory();
        let store = SessionStore::new(directory.path().to_str().unwrap());
        let mut session = stored_session();
        session.refresh_token = "rt-SECRET-VALUE".into();
        store.save(&session).expect("保存应成功");
        let raw_text = String::from_utf8_lossy(&fs::read(&store.path).unwrap()).into_owned();
        assert!(!raw_text.contains("SECRET-VALUE"));
    }
}
