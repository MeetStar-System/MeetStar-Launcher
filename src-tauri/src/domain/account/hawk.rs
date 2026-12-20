//! Authorization 头构造：官方接口用 JSON 字符串文本，共有五种形态
//! （密码、会话、续期、Steam 票据、Epic 令牌）。
//!
//! 关键坑（固定向量测试锁定）：头里的 JSON 必须保持键名
//! `sha256(password+salt)` 原样——serde_json 默认序列化不转义 `+`，本文件成立；
//! 若换成会转义非 ASCII 的序列化路径，键名出现 `\u002B` 后服务端按字面键名取值，必然 401。

use sha2::{Digest, Sha256};

use super::protocol;

/// `sha256(password + 固定盐)` 的小写 hex，即登录载荷里的密码字段。
pub fn compute_password_digest(password: &str) -> String {
    password_digest(password, protocol::HAWK_SALT)
}

fn password_digest(password: &str, salt: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(password.as_bytes());
    hasher.update(salt.as_bytes());
    let digest = hasher.finalize();
    hex_lower(&digest)
}

/// 密码形态：`{"hawk":{"email":..,"sha256(password+salt)":..}}`
pub fn password_header(email: &str, password: &str) -> String {
    // 手工拼装而非 serde_json：键名含括号与加号，且字段顺序由 `password_header_has_hawk_envelope` 逐字锁住
    format!(
        "{{\"hawk\":{{\"email\":\"{}\",\"sha256(password+salt)\":\"{}\"}}}}",
        json_escape(email),
        compute_password_digest(password)
    )
}

/// 已登录请求形态：`{"session":{"token":..}}`
pub fn session_header(session_token: &str) -> String {
    format!(
        "{{\"session\":{{\"token\":\"{}\"}}}}",
        json_escape(session_token)
    )
}

/// 续期形态：`{"renewal":{"token":..}}`
pub fn renewal_header(refresh_token: &str) -> String {
    format!(
        "{{\"renewal\":{{\"token\":\"{}\"}}}}",
        json_escape(refresh_token)
    )
}

/// Steam 票据形态（免密登录）：`{"steam":{"appId":..,"ticket":..}}`
#[cfg(test)]
fn steam_header(app_id: u32, ticket: &str) -> String {
    format!(
        "{{\"steam\":{{\"appId\":{},\"ticket\":\"{}\"}}}}",
        app_id,
        json_escape(ticket)
    )
}

/// Epic id_token 形态：`{"epic":{"id_token":..}}`
#[cfg(test)]
fn epic_header(id_token: &str) -> String {
    format!(
        "{{\"epic\":{{\"id_token\":\"{}\"}}}}",
        json_escape(id_token)
    )
}

/// JSON 字符串字面量转义（引号、反斜杠与控制字符）。
/// 请求头里的邮箱与 token 都来自用户输入，原样塞进 JSON 串会破坏结构。
fn json_escape(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len() + 2);
    for character in value.chars() {
        match character {
            '"' => escaped.push_str("\\\""),
            '\\' => escaped.push_str("\\\\"),
            '\n' => escaped.push_str("\\n"),
            '\r' => escaped.push_str("\\r"),
            '\t' => escaped.push_str("\\t"),
            c if (c as u32) < 0x20 => escaped.push_str(&format!("\\u{:04x}", c as u32)),
            c => escaped.push(c),
        }
    }
    escaped
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut hex = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        hex.push_str(&format!("{byte:02x}"));
    }
    hex
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compute_password_digest_matches_known_vector() {
        assert_eq!(
            password_digest("passw0rd", "example-salt"),
            "a4d0a7689a3714fcf2056d26d3a42f14fd133c82968911e280eea7a2f2456b4e"
        );
    }

    #[test]
    fn compute_password_digest_is_lowercase_hex_of_64_chars() {
        let digest = compute_password_digest("任意密码 with space");
        assert_eq!(digest.len(), 64);
        assert_eq!(digest.to_lowercase(), digest);
    }

    /// 键名与字段顺序逐字锁住：服务端按字面键名取值，顺序或转义变了即 401。
    #[test]
    fn password_header_has_hawk_envelope() {
        assert_eq!(
            password_header("user@example.com", "passw0rd"),
            "{\"hawk\":{\"email\":\"user@example.com\",\"sha256(password+salt)\":\"".to_owned()
                + &compute_password_digest("passw0rd")
                + "\"}}"
        );
    }

    #[test]
    fn dedicated_envelopes() {
        assert_eq!(session_header("abc"), "{\"session\":{\"token\":\"abc\"}}");
        assert_eq!(renewal_header("r1"), "{\"renewal\":{\"token\":\"r1\"}}");
        assert_eq!(
            steam_header(394360, "t"),
            "{\"steam\":{\"appId\":394360,\"ticket\":\"t\"}}"
        );
        assert_eq!(epic_header("jwt"), "{\"epic\":{\"id_token\":\"jwt\"}}");
    }

    #[test]
    fn json_escape_keeps_structure_on_hostile_input() {
        // 引号必须转义：邮箱里塞引号原样进 JSON 会破坏头结构。
        // 直接对照完整头串（与固定向量测试同风格，避免 split 解析歧义）。
        assert_eq!(
            password_header("a\"b", "pw"),
            "{\"hawk\":{\"email\":\"a\\\"b\",\"sha256(password+salt)\":\"".to_string()
                + &compute_password_digest("pw")
                + "\"}}"
        );
    }
}
