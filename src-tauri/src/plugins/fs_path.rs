//! 插件文件访问的路径解析。
//!
//! 权限判定分两种路径：相对路径落进插件私有目录（默认放行），绝对路径
//! 指向私有目录之外（需 `filesystem:read` / `filesystem:write` 授权）。
//! 对外路径保留 `..` 与符号链接的原始形态，由 `check` 判定是否越出用户
//! 显式给出的根；包解包仍用 `permission::normalize_within` 防 zip slip。

use std::path::{Component, Path, PathBuf};

/// 插件文件访问请求的解析结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FilePath {
    /// 相对路径，解析后落在插件私有目录内。
    Private(PathBuf),
    /// 绝对路径或带盘符前缀的路径，指向私有目录之外。
    External(PathBuf),
    /// 相对路径带 `..` 且越出私有目录基准；请求本身不合法。
    Escape,
}

/// 解析一次文件访问请求；相对路径按私有目录基准拼接，绝对路径原样保留。
pub fn resolve(private_dir: &Path, requested: &Path) -> FilePath {
    if requested.is_absolute() {
        return FilePath::External(requested.to_path_buf());
    }
    let mut result = PathBuf::new();
    for component in requested.components() {
        match component {
            Component::Normal(part) => result.push(part),
            Component::CurDir => {}
            Component::ParentDir => {
                if !result.pop() {
                    return FilePath::Escape;
                }
            }
            Component::RootDir | Component::Prefix(_) => {
                return FilePath::External(requested.to_path_buf());
            }
        }
    }
    if result.as_os_str().is_empty() {
        return FilePath::Escape;
    }
    FilePath::Private(private_dir.join(result))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn private() -> PathBuf {
        PathBuf::from("data/plugins/com.example")
    }

    #[test]
    fn relative_path_stays_private() {
        assert_eq!(
            resolve(&private(), Path::new("sub/a.txt")),
            FilePath::Private(private().join("sub/a.txt"))
        );
    }

    #[test]
    fn parent_within_base_stays_private() {
        assert_eq!(
            resolve(&private(), Path::new("sub/../a.txt")),
            FilePath::Private(private().join("a.txt"))
        );
    }

    #[test]
    fn parent_beyond_base_is_escape() {
        assert_eq!(
            resolve(&private(), Path::new("../secret.txt")),
            FilePath::Escape
        );
    }

    #[test]
    fn absolute_path_is_external() {
        assert_eq!(
            resolve(&private(), Path::new("/etc/passwd")),
            FilePath::External(PathBuf::from("/etc/passwd"))
        );
    }

    #[cfg(windows)]
    #[test]
    fn windows_drive_path_is_external() {
        assert_eq!(
            resolve(&private(), Path::new(r"C:\Users\me\a.txt")),
            FilePath::External(PathBuf::from(r"C:\Users\me\a.txt"))
        );
    }
}
