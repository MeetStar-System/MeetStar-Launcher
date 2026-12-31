//! 读取 Clausewitz 模组描述文件的顶层标量、依赖列表及重复目录替换字段。

use std::collections::HashMap;
use std::fs;
use std::path::Path;

const MAX_DESCRIPTOR_BYTES: u64 = 1024 * 1024;

pub(super) fn read(path: &Path) -> Result<(String, HashMap<String, String>), String> {
    let (text, details) = read_details(path)?;
    Ok((text, details.fields))
}

pub(super) struct Details {
    pub fields: HashMap<String, String>,
    pub dependencies: Option<Vec<String>>,
    pub replace_paths: Vec<String>,
    pub portable_text: String,
    pub location_ranges: Vec<std::ops::Range<usize>>,
}

pub(super) fn read_details(path: &Path) -> Result<(String, Details), String> {
    if fs::metadata(path).map_err(|e| e.to_string())?.len() > MAX_DESCRIPTOR_BYTES {
        return Err(format!("描述文件过大：{}", path.display()));
    }
    let text = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let fields = parse_details(&text)?;
    Ok((text, fields))
}

/// 解析描述文本字段表；供无描述文件的游戏适配器从合成文本取字段。
pub(super) fn parse_details_fields(text: &str) -> HashMap<String, String> {
    parse_details(text)
        .map(|details| details.fields)
        .unwrap_or_default()
}

fn parse_details(text: &str) -> Result<Details, String> {
    let original_len = text.len();
    let mut location_ranges = Vec::new();
    let text = text.trim_start_matches('\u{feff}');
    let mut chars = text.char_indices().peekable();
    let mut tokens = Vec::new();
    while let Some((start, ch)) = chars.next() {
        let token = match ch {
            '#' => {
                for (_, next) in chars.by_ref() {
                    if next == '\n' {
                        break;
                    }
                }
                continue;
            }
            '"' => {
                let mut value = String::new();
                let mut closed = false;
                while let Some((_, next)) = chars.next() {
                    if next == '"' {
                        closed = true;
                        break;
                    }
                    if next == '\\' && chars.peek().is_some_and(|(_, next)| *next == '"') {
                        value.push(chars.next().unwrap().1);
                        continue;
                    }
                    value.push(next);
                }
                if !closed {
                    return Err("描述文件字符串未闭合".into());
                }
                (value, true)
            }
            '=' | '{' | '}' => (ch.to_string(), false),
            ch if ch.is_whitespace() => continue,
            ch => {
                let mut value = ch.to_string();
                while let Some(&(_, next)) = chars.peek() {
                    if next.is_whitespace() || matches!(next, '=' | '{' | '}' | '#' | '"') {
                        break;
                    }
                    value.push(chars.next().unwrap().1);
                }
                (value, false)
            }
        };
        tokens.push((
            token.0,
            token.1,
            start,
            chars.peek().map_or(text.len(), |(index, _)| *index),
        ));
    }
    let mut fields = HashMap::new();
    let mut dependencies = None;
    let mut replace_paths = Vec::new();
    let mut excluded = Vec::new();
    let mut depth = 0usize;
    for (index, token) in tokens.iter().enumerate() {
        match (token.0.as_str(), token.1) {
            ("{", false) => depth += 1,
            ("}", false) => {
                depth = depth.checked_sub(1).ok_or("描述文件括号不匹配")?;
            }
            _ if depth == 0 && !token.1 => {
                if let [equals, value, ..] = &tokens[index + 1..] {
                    if equals.0 == "="
                        && !equals.1
                        && (value.1 || !matches!(value.0.as_str(), "{" | "}" | "="))
                    {
                        // 扩展字段仅保留在快照原文中，避免进入启动器的业务字段表。
                        if matches!(
                            token.0.as_str(),
                            "name"
                                | "version"
                                | "supported_version"
                                | "picture"
                                | "category"
                                | "path"
                                | "archive"
                                | "remote_file_id"
                        ) {
                            fields.insert(token.0.clone(), value.0.clone());
                        }
                        if token.0 == "replace_path" {
                            replace_paths.push(value.0.clone());
                            if replace_paths.len() > 2000 {
                                return Err("目录替换条目超限".into());
                            }
                        }
                        if matches!(token.0.as_str(), "path" | "archive" | "remote_file_id") {
                            if token.0 != "remote_file_id" {
                                let offset = original_len - text.len();
                                location_ranges.push(offset + value.2..offset + value.3);
                            }
                            excluded.push((token.2, value.3));
                        }
                    } else if token.0 == "dependencies"
                        && equals.0 == "="
                        && !equals.1
                        && value.0 == "{"
                        && !value.1
                    {
                        let mut values = Vec::new();
                        for item in &tokens[index + 3..] {
                            if !item.1 && item.0 == "}" {
                                break;
                            }
                            if !item.1 && matches!(item.0.as_str(), "{" | "=") {
                                return Err("依赖列表包含不支持的结构".into());
                            }
                            values.push(item.0.clone());
                            if values.len() > 2000 {
                                return Err("依赖列表条目超限".into());
                            }
                        }
                        dependencies = Some(values);
                    }
                }
            }
            _ => {}
        }
    }
    if depth != 0 {
        return Err("描述文件括号未闭合".into());
    }
    let mut portable_text = String::new();
    let mut cursor = 0;
    for (start, end) in excluded {
        if start < cursor {
            continue;
        }
        portable_text.push_str(&text[cursor..start]);
        cursor = end;
    }
    portable_text.push_str(&text[cursor..]);
    Ok(Details {
        fields,
        dependencies,
        replace_paths,
        portable_text,
        location_ranges,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignores_extension_fields_without_changing_portable_text() {
        let text = r#"extra="value" tags={ name="nested" } name="shown" custom={ path="ignored" }"#;
        let details = parse_details(text).unwrap();
        assert_eq!(details.fields.len(), 1);
        assert_eq!(details.fields["name"], "shown");
        assert_eq!(details.portable_text, text);
    }

    #[test]
    fn reads_top_level_fields_and_skips_lists() {
        let fields = parse_details("\u{feff}name=\"A # B\"\n tags={ name=\"ignored\" } # note\n supported_version=\"1.16.*\"").unwrap().fields;
        assert_eq!(fields["name"], "A # B");
        assert_eq!(fields["supported_version"], "1.16.*");
        assert!(parse_details("tags={").is_err());
    }

    #[test]
    fn reads_dependencies_and_repeated_replacements() {
        let details = parse_details("name=\"Mod\" dependencies={ \"Base\" \"Other\" } replace_path=\"history\" replace_path=\"common\" path=\"C:/mods\"\n").unwrap();
        assert_eq!(details.dependencies.unwrap(), ["Base", "Other"]);
        assert_eq!(details.replace_paths, ["history", "common"]);
        assert!(!details.portable_text.contains("C:/mods"));
        assert!(details.portable_text.contains("replace_path"));
    }
}
