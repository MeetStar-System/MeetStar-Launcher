//! 插件文件读写的授权判定与落点解析。
//!
//! 相对路径落进插件私有目录：默认放行，不查授权表。绝对路径指向私有目录
//! 之外：必须已授予对应的 `filesystem:read` / `filesystem:write`，且路径
//! 规范化后仍落在用户显式给出的「外部根」内，越出即拒绝。安装对话框的
//! 授权说明与这里的判定保持一致。

use std::path::{Path, PathBuf};

use crate::plugins::permission::{self, DeniedReason};

/// 一次文件访问请求的最终判定。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FileAccess {
    /// 允许访问，给出规范化后的绝对路径形状。
    Allowed(PathBuf),
    /// 权限未授予。
    Denied(DeniedReason),
}

/// 判定一次插件文件读写。
///
/// `granted` 是安装时用户同意的权限表；`permission` 取
/// `permission::perm::FILESYSTEM_READ` / `FILESYSTEM_WRITE`；`private_dir`
/// 是插件私有目录；`external_root` 是对外路径的可访问上界，取用户数据目录。
pub fn check_file_access(
    granted: &[String],
    permission: &str,
    requested: &Path,
    private_dir: &Path,
    external_root: &Path,
) -> FileAccess {
    if !permission::is_known_permission(permission) {
        return FileAccess::Denied(DeniedReason::NotGranted);
    }
    let resolved = match super::fs_path::resolve(private_dir, requested) {
        super::fs_path::FilePath::Private(path) => return FileAccess::Allowed(path),
        super::fs_path::FilePath::Escape => return FileAccess::Denied(DeniedReason::PathEscape),
        super::fs_path::FilePath::External(path) => path,
    };
    if !granted.iter().any(|item| item == permission) {
        return FileAccess::Denied(DeniedReason::NotGranted);
    }
    match resolved.strip_prefix(external_root) {
        Ok(remainder) => match permission::normalize_within(external_root, remainder) {
            Ok(path) if path.starts_with(external_root) => FileAccess::Allowed(path),
            _ => FileAccess::Denied(DeniedReason::PathEscape),
        },
        Err(_) => FileAccess::Denied(DeniedReason::PathEscape),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugins::permission::perm;
    use std::path::Path;

    fn grants(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    fn temp_root(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("msl-fs-test-{name}"));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn private_dir_access_needs_no_grant() {
        assert_eq!(
            check_file_access(
                &[],
                perm::FILESYSTEM_READ,
                Path::new("a.txt"),
                Path::new("data/plugins/com.example"),
                Path::new("data"),
            ),
            FileAccess::Allowed(PathBuf::from("data/plugins/com.example/a.txt"))
        );
    }

    #[test]
    fn external_read_with_grant_is_allowed() {
        let root = temp_root("read-granted");
        let target = root.join("shared/note.txt");
        assert_eq!(
            check_file_access(
                &grants(&[perm::FILESYSTEM_READ]),
                perm::FILESYSTEM_READ,
                &target,
                Path::new("data/plugins/com.example"),
                &root,
            ),
            FileAccess::Allowed(target)
        );
    }

    #[test]
    fn external_read_without_grant_is_denied() {
        let root = temp_root("read-denied");
        let target = root.join("shared/note.txt");
        assert_eq!(
            check_file_access(
                &[],
                perm::FILESYSTEM_READ,
                &target,
                Path::new("data/plugins/com.example"),
                &root,
            ),
            FileAccess::Denied(DeniedReason::NotGranted)
        );
    }

    #[test]
    fn external_path_outside_root_is_rejected() {
        let root = temp_root("outside-root");
        let outside = root.parent().unwrap().join("outside-root/note.txt");
        assert_eq!(
            check_file_access(
                &grants(&[perm::FILESYSTEM_READ]),
                perm::FILESYSTEM_READ,
                &outside,
                Path::new("data/plugins/com.example"),
                &root,
            ),
            FileAccess::Denied(DeniedReason::PathEscape)
        );
    }

    #[test]
    fn relative_escape_is_rejected_even_with_grant() {
        assert_eq!(
            check_file_access(
                &grants(&[perm::FILESYSTEM_READ]),
                perm::FILESYSTEM_READ,
                Path::new("../secret.txt"),
                Path::new("data/plugins/com.example"),
                Path::new("data"),
            ),
            FileAccess::Denied(DeniedReason::PathEscape)
        );
    }

    #[test]
    fn undeclared_permission_is_rejected() {
        assert_eq!(
            check_file_access(
                &grants(&[perm::NETWORK_FETCH]),
                "shell:execute",
                Path::new("a.txt"),
                Path::new("data/plugins/com.example"),
                Path::new("data"),
            ),
            FileAccess::Denied(DeniedReason::NotGranted)
        );
    }
}
