//! 按构建期映射提供的候选名读取响应，保留候选顺序及大小写兼容。

use chrono::{DateTime, Utc};
use serde_json::Value;

/// 在对象上按候选名顺序做大小写不敏感查找，返回第一个命中值。
pub fn field<'a>(value: &'a Value, names: &[&str]) -> Option<&'a Value> {
    let object = value.as_object()?;
    for name in names {
        for (key, item) in object {
            if key.eq_ignore_ascii_case(name) {
                return Some(item);
            }
        }
    }
    None
}

/// 字符串字段；数值字段按整数十进制转成字符串。
pub fn string_field(value: &Value, names: &[&str]) -> Option<String> {
    match field(value, names)? {
        Value::String(text) => Some(text.clone()),
        Value::Number(number) => {
            if let Some(integer) = number.as_i64() {
                Some(integer.to_string())
            } else {
                number.as_f64().map(|float| float.to_string())
            }
        }
        _ => None,
    }
}

/// 布尔字段；仅真值返回 true，缺字段与假值同语义（调用方按「未勾选」处理）。
pub fn bool_field(value: &Value, names: &[&str]) -> bool {
    matches!(field(value, names), Some(Value::Bool(true)))
}

/// 整数字段。
pub fn int_field(value: &Value, names: &[&str]) -> Option<i64> {
    field(value, names)?.as_i64()
}

/// 用 RFC 3339 解析时间字段。字段缺失或格式无效时返回 None。
pub fn time_field(value: &Value, names: &[&str]) -> Option<DateTime<Utc>> {
    let raw = string_field(value, names)?;
    DateTime::parse_from_rfc3339(&raw)
        .ok()
        .map(|parsed| parsed.with_timezone(&Utc))
}

/// 解析 JSON 文本，失败返回 None（调用方决定是否视为协议错误）。
pub fn parse(text: &str) -> Option<Value> {
    if text.trim().is_empty() {
        return None;
    }
    serde_json::from_str(text).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn field_is_case_insensitive_and_ordered() {
        let value = json!({"Item_Key": "u1", "item_key": "u2"});
        // 候选名按顺序：ITEM_KEY 未命中（键是 Item_Key，大小写不敏感命中）
        assert_eq!(string_field(&value, &["ITEM_KEY"]).as_deref(), Some("u1"));
        // 同一候选名在对象里出现两次时取首次插入序
        assert_eq!(string_field(&value, &["item_key"]).as_deref(), Some("u1"));
    }

    #[test]
    fn string_field_accepts_numeric_item_key() {
        let value = json!({"item_key": 123456789u64});
        assert_eq!(
            string_field(&value, &["item_key"]).as_deref(),
            Some("123456789")
        );
    }

    #[test]
    fn time_field_parses_rfc3339() {
        let value = json!({"timestamp": "2030-01-01T00:00:00.000Z"});
        let parsed = time_field(&value, &["timestamp"]).expect("RFC 3339 时间应可解析");
        assert_eq!(parsed.to_rfc3339(), "2030-01-01T00:00:00+00:00");
        assert!(time_field(&json!({"x": "not-a-time"}), &["x"]).is_none());
    }
}
