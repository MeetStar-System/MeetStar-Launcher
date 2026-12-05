//! 账户头像取 Cravatar（https://cravatar.com/developer/api/）：把邮箱规范化后取 MD5 拼进路径。
//!
//! 移植自 WPF 版 `Services/AvatarService.cs`。规范化是三步：去首尾空格 → 全部小写 → MD5。
//! 少任何一步都会算出不存在的哈希，表现是所有人都拿到默认图。
//! 哈希发给第三方是这套服务的固有代价，只发摘要不发地址。
//! `d=404` 是刻意的：不给 d 时 Cravatar 会给每个未注册邮箱随机生成几何图，
//! 界面会拿一张随机怪图当头像；返回 404 让图片加载失败，回退到首字母。

use md5::{Digest, Md5};

const AVATAR_ORIGIN: &str = "https://cravatar.com/avatar/";

/// Cravatar 接受的尺寸范围；超出后它自己会夹取，这里先夹好免得发出无意义的请求。
const MIN_SIZE: i32 = 1;
const MAX_SIZE: i32 = 2048;

/// 邮箱为空（未登录、模块缺席、资料没拿到）时返回 None，调用方据此显示首字母或图标，
/// 不发请求。打码邮箱（`kxx*****@q*.com`）一律当作没有邮箱：
/// Cravatar 只认完整地址算出的哈希，拿打码串去算只会永远 404，还把这一串打码串的摘要发给第三方。
pub fn resolve(email: Option<&str>, size: f64) -> Option<String> {
    let address = email.unwrap_or("").trim().to_lowercase();
    if address.is_empty() || address.contains('*') {
        return None;
    }

    let clamped = (size.round() as i32).clamp(MIN_SIZE, MAX_SIZE);

    // 2x：20px 的头像在 150% 缩放的屏幕上用原尺寸请求会糊
    let scale = clamped * 2;
    Some(format!(
        "{AVATAR_ORIGIN}{}?s={}&d=404",
        md5_hex(&address),
        scale.min(MAX_SIZE)
    ))
}

/// 小写十六进制的 MD5。
fn md5_hex(text: &str) -> String {
    let mut hasher = Md5::new();
    hasher.update(text.as_bytes());
    let digest = hasher.finalize();
    let mut out = String::with_capacity(32);
    for byte in digest {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

/// 从本机文件读一张图。读不到或路径非法时返回 None，由调用方回退。
/// 前端拿字节自己拼 data URI。
pub fn try_load_image(path: Option<&str>) -> Option<Vec<u8>> {
    let path = path.map(str::trim).filter(|p| !p.is_empty())?;
    let path = std::path::Path::new(path);
    if !path.is_file() {
        return None;
    }
    // 读完全量就关句柄，不会锁住用户后续要换的文件
    std::fs::read(path).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masked_or_empty_email_is_rejected() {
        assert!(resolve(None, 20.0).is_none());
        assert!(resolve(Some(""), 20.0).is_none());
        assert!(resolve(Some("kxx*****@q*.com"), 20.0).is_none());
    }

    #[test]
    fn normalized_md5_is_lowercase() {
        let url = resolve(Some("  User@Example.COM  "), 20.0).expect("合法邮箱应出 URL");
        assert!(url.starts_with("https://cravatar.com/avatar/"));
        assert!(url.contains("&d=404"));
        assert!(url.ends_with("?s=40&d=404"));
        let hash = url
            .trim_start_matches("https://cravatar.com/avatar/")
            .split('?')
            .next()
            .expect("应有哈希段");
        assert_eq!(hash.len(), 32);
        assert!(hash
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
    }
}
