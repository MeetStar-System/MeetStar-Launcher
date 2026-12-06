//! 外观写入的归一化守卫。
//!
//! 主题、材质、表面、背景档、强调色与数值范围在这里收敛；旧配置缺字段时
//! 由 `AppearanceSettings` 的 serde 默认值回落。改动规则先改本文件单测。

/// 主题枚举名归一：只认 light/dark，其余回落当前值。
pub fn theme(value: &str, fallback: &str) -> String {
    match value {
        "light" | "dark" => value.into(),
        _ => fallback.into(),
    }
}

/// 材质枚举名归一：acrylic / frosted / solid。
pub fn material(value: &str, fallback: &str) -> String {
    match value {
        "acrylic" | "frosted" | "solid" => value.into(),
        _ => fallback.into(),
    }
}

/// 窗口表面归一：transparent / opaque。
pub fn surface(value: &str, fallback: &str) -> String {
    match value {
        "transparent" | "opaque" => value.into(),
        _ => fallback.into(),
    }
}

/// 背景档归一：none / grid / image。
pub fn background(value: &str, fallback: &str) -> String {
    match value {
        "none" | "grid" | "image" => value.into(),
        _ => fallback.into(),
    }
}

/// 强调色归一：default 或 #rrggbb（补全 # 前缀并小写），其余回落 default。
pub fn accent(value: Option<&str>) -> String {
    let Some(v) = value.map(str::trim).filter(|s| !s.is_empty()) else {
        return "default".into();
    };
    if v.eq_ignore_ascii_case("default") {
        return "default".into();
    }

    let trimmed = if v.len() == 6 && v.chars().all(|c| c.is_ascii_hexdigit()) {
        format!("#{v}")
    } else {
        v.to_string()
    };

    let hex_ok = trimmed.len() == 7
        && trimmed.starts_with('#')
        && trimmed[1..].chars().all(|c| c.is_ascii_hexdigit());
    if hex_ok {
        trimmed.to_lowercase()
    } else {
        "default".into()
    }
}

/// 日志级别归一：只认 debug / info / warn / error，其余回落当前值。
///
/// 与其他枚举不同，这里大小写不敏感并去空白：该值来自设置页下拉与配置文件两个
/// 来源，同一个档位不该因为写了大写就叫非法。
pub fn log_level(value: &str, fallback: &str) -> String {
    match value.trim().to_ascii_lowercase().as_str() {
        "debug" => "debug".into(),
        "info" => "info".into(),
        "warn" => "warn".into(),
        "error" => "error".into(),
        _ => fallback.into(),
    }
}

/// 连续空白压成一个空格，再按 max 截断：粘贴进来的多行文本不该撑出两行。
pub fn line(value: Option<&str>, max: usize) -> String {
    let Some(v) = value.map(str::trim).filter(|s| !s.is_empty()) else {
        return String::new();
    };
    let collapsed = v.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(max).collect()
}

/// 把整数夹到闭区间 [min, max]。
pub fn clamp_i32(value: i32, min: i32, max: i32) -> i32 {
    value.clamp(min, max)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accent_accepts_hex_and_prefixless() {
        assert_eq!(accent(Some("#AABBCC")), "#aabbcc");
        assert_eq!(accent(Some("aabbcc")), "#aabbcc");
        assert_eq!(accent(Some("default")), "default");
        assert_eq!(accent(Some("zzz")), "default");
        assert_eq!(accent(None), "default");
    }

    #[test]
    fn line_collapses_whitespace_and_truncates() {
        assert_eq!(line(Some("  a   b  "), 36), "a b");
        assert_eq!(line(Some("一二三四五"), 3), "一二三");
        assert_eq!(line(Some("   "), 36), "");
        assert_eq!(line(None, 36), "");
    }

    #[test]
    fn enums_fall_back() {
        assert_eq!(theme("classic", "dark"), "dark");
        assert_eq!(material("glass", "solid"), "solid");
        assert_eq!(background("wallpaper", "grid"), "grid");
    }

    #[test]
    fn log_level_accepts_four_names() {
        for value in ["debug", "info", "warn", "error"] {
            assert_eq!(log_level(value, "info"), value);
        }
        // 设置页与配置文件两个来源，大小写与空白都归一
        assert_eq!(log_level("DEBUG", "info"), "debug");
        assert_eq!(log_level(" Warn ", "info"), "warn");
        assert_eq!(log_level("trace", "info"), "info");
        assert_eq!(log_level("", "warn"), "warn");
    }
}
