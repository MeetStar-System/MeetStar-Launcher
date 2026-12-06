//! 插件权限常量、授权表与判定。
//!
//! 权限按 `资源:动作` 命名，安装时由用户逐项授予并持久化到 `plugins.json`。
//! 插件私有目录内读写默认放行；私有目录外路径先规范化再按授权表校验。

use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};

pub mod perm {
    pub const NETWORK_FETCH: &str = "network:fetch";
    pub const CLIPBOARD_READ: &str = "clipboard:read";
    pub const FILESYSTEM_READ: &str = "filesystem:read";
    pub const FILESYSTEM_WRITE: &str = "filesystem:write";
    pub const BUS_SUBSCRIBE: &str = "bus:subscribe";
    pub const BUS_PUBLISH: &str = "bus:publish";
    pub const LOG_WRITE: &str = "log:write";
    pub const WASM_EXECUTE: &str = "wasm:execute";
}

/// 安装时可授予用户的权限白名单；`wasm:execute` 为加载隐含，不列入清单。
pub const GRANTABLE_PERMISSIONS: &[&str] = &[
    perm::NETWORK_FETCH,
    perm::CLIPBOARD_READ,
    perm::FILESYSTEM_READ,
    perm::FILESYSTEM_WRITE,
    perm::BUS_SUBSCRIBE,
    perm::BUS_PUBLISH,
    perm::LOG_WRITE,
];

/// 单个插件的授权记录。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Grant {
    pub plugin_id: String,
    pub permissions: Vec<String>,
}

/// 判定失败的具体原因，调用方据此映射稳定错误码。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeniedReason {
    NotGranted,
    PathEscape,
}

/// 判断权限项在白名单内。
pub fn is_known_permission(permission: &str) -> bool {
    GRANTABLE_PERMISSIONS.contains(&permission) || permission == perm::WASM_EXECUTE
}

/// 规范化路径：拒绝 `..` 越过基准目录、绝对路径与空路径。
/// 返回相对基准目录的规范化路径；越界时返回 `DeniedReason::PathEscape`。
pub fn normalize_within(base: &Path, candidate: &Path) -> Result<PathBuf, DeniedReason> {
    let mut result = PathBuf::new();
    for component in candidate.components() {
        match component {
            Component::Normal(part) => result.push(part),
            Component::CurDir => {}
            Component::ParentDir => {
                if !result.pop() {
                    return Err(DeniedReason::PathEscape);
                }
            }
            Component::RootDir | Component::Prefix(_) => return Err(DeniedReason::PathEscape),
        }
    }
    if result.as_os_str().is_empty() {
        return Err(DeniedReason::PathEscape);
    }
    Ok(base.join(result))
}

/// 判定一次宿主能力调用。
///
/// `granted` 是安装时用户同意的权限表；`path` 为 `Some` 时按资源类型
/// 选 `filesystem:read` / `filesystem:write`，并先做路径规范化。
/// 私有目录内读写默认放行；私有目录外缺授权返回 `NotGranted`。
pub fn check(
    granted: &[String],
    permission: &str,
    path: Option<&Path>,
    private_dir: &Path,
) -> Result<(), DeniedReason> {
    if !is_known_permission(permission) {
        return Err(DeniedReason::NotGranted);
    }
    let normalized = private_dir.to_path_buf();
    if let Some(requested) = path {
        let resolved = normalize_within(&normalized, requested)?;
        if resolved.starts_with(&normalized) {
            return Ok(());
        }
    }
    if granted.iter().any(|p| p == permission) {
        Ok(())
    } else {
        Err(DeniedReason::NotGranted)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn grants(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn private_dir_access_is_allowed_without_grant() {
        let private = Path::new("data/plugins/com.example");
        assert_eq!(
            check(
                &[],
                perm::FILESYSTEM_READ,
                Some(Path::new("a.txt")),
                private
            ),
            Ok(())
        );
        assert_eq!(
            check(
                &[],
                perm::FILESYSTEM_WRITE,
                Some(Path::new("sub/b.txt")),
                private
            ),
            Ok(())
        );
    }

    #[test]
    fn parent_escape_is_rejected() {
        let private = Path::new("data/plugins/com.example");
        assert_eq!(
            check(
                &grants(&[perm::FILESYSTEM_READ]),
                perm::FILESYSTEM_READ,
                Some(Path::new("../secret")),
                private
            ),
            Err(DeniedReason::PathEscape)
        );
        assert_eq!(
            check(
                &grants(&[perm::FILESYSTEM_READ]),
                perm::FILESYSTEM_READ,
                Some(Path::new("a/../../secret")),
                private
            ),
            Err(DeniedReason::PathEscape)
        );
    }

    #[test]
    fn absolute_path_is_rejected() {
        let private = Path::new("data/plugins/com.example");
        assert_eq!(
            check(
                &grants(&[perm::FILESYSTEM_READ]),
                perm::FILESYSTEM_READ,
                Some(Path::new("/etc/passwd")),
                private
            ),
            Err(DeniedReason::PathEscape)
        );
    }

    #[test]
    fn undeclared_capability_is_rejected() {
        let private = Path::new("data/plugins/com.example");
        assert_eq!(
            check(
                &grants(&[perm::FILESYSTEM_READ]),
                perm::NETWORK_FETCH,
                None,
                private
            ),
            Err(DeniedReason::NotGranted)
        );
    }

    #[test]
    fn granted_capability_is_allowed() {
        let private = Path::new("data/plugins/com.example");
        assert_eq!(
            check(
                &grants(&[perm::NETWORK_FETCH]),
                perm::NETWORK_FETCH,
                None,
                private
            ),
            Ok(())
        );
    }

    #[test]
    fn unknown_permission_is_rejected() {
        let private = Path::new("data/plugins/com.example");
        assert_eq!(
            check(&grants(&["shell:execute"]), "shell:execute", None, private),
            Err(DeniedReason::NotGranted)
        );
    }

    #[test]
    fn whitelist_rejects_unknown() {
        assert!(is_known_permission(perm::FILESYSTEM_READ));
        assert!(is_known_permission(perm::WASM_EXECUTE));
        assert!(!is_known_permission("shell:execute"));
    }
}
