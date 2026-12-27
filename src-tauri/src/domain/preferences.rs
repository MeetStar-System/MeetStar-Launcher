//! 共享官启的 pdx_settings.txt。仅处理已存在的标准分行字段，未知行按原字节保留。
//! 游戏目录的布局仅用于筛选选项，不接受前端提供的路径或任意配置键。

use super::mods::{self, Kind};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fs, io::Read, path::Path};

const INVALID: &str = "GAME_SETTINGS_INVALID:";
const CHANGED: &str = "GAME_SETTINGS_CHANGED:";
const LIMIT: u64 = 256 * 1024;
fn io_error(e: impl std::fmt::Display) -> String {
    format!("GAME_SETTINGS_IO: {e}")
}

/// 保存请求携带打开对话框时的原文，用于检测外部修改。
#[derive(Deserialize)]
pub struct Edit {
    revision: String,
    values: BTreeMap<String, String>,
}
/// 官启设置原文与可编辑字段，原文只用于回传校验。
#[derive(Serialize)]
pub struct Preferences {
    revision: String,
    fields: Vec<Field>,
}
#[derive(Serialize)]
struct Field {
    key: String,
    value: String,
    options: Vec<(String, String)>,
    #[serde(skip)]
    range: std::ops::Range<usize>,
}

fn read(path: &Path) -> Result<Option<String>, String> {
    let file = match fs::File::open(path) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(io_error(e)),
    };
    let mut text = String::new();
    file.take(LIMIT + 1)
        .read_to_string(&mut text)
        .map_err(io_error)?;
    if text.len() as u64 > LIMIT {
        return Err(INVALID.into());
    }
    Ok(Some(text))
}

fn fields(
    text: &str,
    layout: &serde_json::Value,
    monitors: &[String],
) -> Result<Vec<Field>, String> {
    let mut stack = Vec::new();
    let mut result = Vec::<Field>::new();
    let mut offset = 0;
    for raw in text.split_inclusive('\n') {
        let start = offset;
        offset += raw.len();
        let line = raw.trim_start_matches('\u{feff}').trim();
        if line == "}" {
            stack.pop().ok_or(INVALID)?;
            continue;
        }
        let Some((left, right)) = line.split_once('=') else {
            continue;
        };
        let key = left.trim().trim_matches('"');
        let right = right.trim();
        if right == "{" {
            stack.push(key);
            continue;
        }
        let [category, name] = stack.as_slice() else {
            continue;
        };
        let (category, name) = (*category, *name);
        if !matches!(
            (category, name),
            (
                "Graphics",
                "renderer"
                    | "display_mode"
                    | "display_index"
                    | "fullscreen_resolution"
                    | "windowed_resolution"
                    | "refreshRate"
                    | "vsync"
            ) | ("System", "language")
        ) {
            continue;
        }
        if key != if name == "vsync" { "enabled" } else { "value" } {
            continue;
        }
        let Some(spec) = layout
            .as_array()
            .ok_or(INVALID)?
            .iter()
            .find(|s| s["category"] == category)
            .and_then(|s| s["settings"].as_array())
            .and_then(|settings| settings.iter().find(|s| s["name"] == name))
        else {
            continue;
        };
        let value = right.trim_matches('"');
        if right != value && right != format!("\"{value}\"") {
            return Err(INVALID.into());
        }
        if value.is_empty() || value.len() > 100 || result.iter().any(|f| f.key == name) {
            return Err(INVALID.into());
        }
        let mut options: Vec<(String, String)> = match name {
            "vsync" => vec![("yes".into(), String::new()), ("no".into(), String::new())],
            "display_index" => monitors
                .iter()
                .enumerate()
                .take(if spec["providerArgs"]["variant"] == "onlyFirst" {
                    1
                } else {
                    monitors.len()
                })
                .map(|(i, label)| (i.to_string(), label.clone()))
                .collect(),
            "refreshRate" | "fullscreen_resolution" | "windowed_resolution" => vec![],
            _ => spec["options"]
                .as_array()
                .ok_or(INVALID)?
                .iter()
                .filter_map(|o| {
                    let v = o["value"].as_str()?;
                    if !v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
                        return None;
                    }
                    Some((v.into(), o["label"].as_str().unwrap_or(v).into()))
                })
                .collect(),
        };
        if !matches!(
            name,
            "refreshRate" | "fullscreen_resolution" | "windowed_resolution"
        ) && !options.iter().any(|(v, _)| v == value)
        {
            options.push((value.into(), value.into()))
        }
        // 用原行尾部的长度反推字节位置，保留 BOM、缩进、引号和换行。
        let index = start + raw.find('=').ok_or(INVALID)? + 1;
        let suffix = &text[index..offset];
        let index =
            index + suffix.len() - suffix.trim_start().len() + usize::from(right.starts_with('"'));
        result.push(Field {
            key: name.into(),
            value: value.into(),
            options,
            range: index..index + value.len(),
        });
    }
    if !stack.is_empty() || result.is_empty() {
        return Err(INVALID.into());
    }
    Ok(result)
}
fn patch(text: &str, fields: &[Field], edit: Edit) -> Result<String, String> {
    if edit.revision != text {
        return Err(CHANGED.into());
    }
    let mut values = edit.values;
    let mut next = text.to_owned();
    for field in fields.iter().rev() {
        let Some(value) = values.remove(&field.key) else {
            continue;
        };
        if value == field.value {
            continue;
        }
        let number = |s: &str, min: u32, max: u32| {
            s.bytes().all(|b| b.is_ascii_digit())
                && s.parse::<u32>().is_ok_and(|n| (min..=max).contains(&n))
        };
        let valid = match field.key.as_str() {
            "refreshRate" => number(&value, 24, 1000),
            "fullscreen_resolution" | "windowed_resolution" => value
                .split_once('x')
                .is_some_and(|(w, h)| number(w, 640, 16384) && number(h, 480, 16384)),
            _ => field.options.iter().any(|(v, _)| v == &value),
        };
        if !valid || value.len() > 100 {
            return Err(INVALID.into());
        }
        next.replace_range(field.range.clone(), &value);
    }
    if !values.is_empty() {
        return Err(INVALID.into());
    }
    Ok(next)
}

/// 缺少适配、布局或用户文件时返回 None。版本冲突由界面要求重新打开，写失败保留备份。
pub fn access(
    exe: &Path,
    documents: &Path,
    monitors: &[String],
    edit: Option<Edit>,
) -> Result<Option<Preferences>, String> {
    let Some(Kind::Paradox(profile)) = mods::game_kind(&exe.to_string_lossy()) else {
        return Ok(None);
    };
    let dir = profile.data_dir(documents);
    let path = dir.join("pdx_settings.txt");
    let Some(mut text) = read(&path)? else {
        return Ok(None);
    };
    let Some(layout) = read(&exe.parent().ok_or(INVALID)?.join("settings-layout.json"))? else {
        return Ok(None);
    };
    let layout =
        serde_json::from_str(layout.trim_start_matches('\u{feff}')).map_err(|_| INVALID)?;
    let mut parsed = fields(&text, &layout, monitors)?;
    if let Some(edit) = edit {
        super::launcher::ensure_stopped(exe)?;
        let next = patch(&text, &parsed, edit)?;
        if next != text {
            parsed = fields(&next, &layout, monitors)?;
            mods::atomic_write(&dir.join("pdx_settings.txt.msl.bak"), text.as_bytes())
                .map_err(io_error)?;
            if read(&path)?.as_ref() != Some(&text) {
                return Err(CHANGED.into());
            }
            mods::atomic_write(&path, next.as_bytes()).map_err(io_error)?;
            text = next;
        }
    }
    Ok(Some(Preferences {
        revision: text,
        fields: parsed,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn saves_only_declared_fields_with_backup() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let exe = root.join("hoi4.exe");
        let dir = root.join("Paradox Interactive/Hearts of Iron IV");
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("pdx_settings.txt");
        let source = r#""Graphics"={
 "renderer"={
  value="dx11"
  version=0
 }
 "display_index"={
  value="0"
 }
}
"#;
        fs::write(&file, source).unwrap();
        fs::write(root.join("settings-layout.json"),r#"[{"category":"Graphics","settings":[{"name":"renderer","options":[{"value":"dx11"},{"value":"opengl"}]}]}]"#).unwrap();
        let load = |edit| access(&exe, root, &[], edit).unwrap().unwrap();
        let prefs = load(None);
        assert_eq!(prefs.fields.len(), 1);
        let updated = load(Some(Edit {
            revision: prefs.revision,
            values: BTreeMap::from([("renderer".into(), "opengl".into())]),
        }));
        assert_eq!(updated.revision, source.replace("dx11", "opengl"));
        assert_eq!(fs::read_to_string(file).unwrap(), updated.revision);
        assert_eq!(
            fs::read_to_string(dir.join("pdx_settings.txt.msl.bak")).unwrap(),
            source
        );
    }

    #[test]
    #[ignore = "需要本机已安装的游戏布局和官启配置"]
    fn installed_layout_round_trip() {
        let exe_path = std::env::var("MSL_TEST_GAME_EXE").unwrap();
        let exe = Path::new(&exe_path);
        let documents = std::env::var("MSL_TEST_DOCUMENTS").unwrap();
        let Some(Kind::Paradox(profile)) = mods::game_kind(&exe_path) else {
            panic!()
        };
        let temp = tempfile::tempdir().unwrap();
        let copy_dir = profile.data_dir(temp.path());
        fs::create_dir_all(&copy_dir).unwrap();
        fs::copy(
            profile
                .data_dir(Path::new(&documents))
                .join("pdx_settings.txt"),
            copy_dir.join("pdx_settings.txt"),
        )
        .unwrap();
        let load = |edit| {
            access(exe, temp.path(), &["1".into()], edit)
                .unwrap()
                .unwrap()
        };
        let original = load(None);
        let mode = original
            .fields
            .iter()
            .find(|f| f.key == "display_mode")
            .unwrap();
        let next = mode
            .options
            .iter()
            .find(|(v, _)| v != &mode.value)
            .unwrap()
            .0
            .clone();
        let updated = load(Some(Edit {
            revision: original.revision.clone(),
            values: BTreeMap::from([("display_mode".into(), next)]),
        }));
        assert_ne!(updated.revision, original.revision);
        assert_eq!(
            load(Some(Edit {
                revision: updated.revision,
                values: BTreeMap::from([("display_mode".into(), mode.value.clone())])
            }))
            .revision,
            original.revision
        );
    }

    #[test]
    fn preserves_unknown_values_and_rejects_stale_edits() {
        let source = "\"Graphics\"={\r\n\"vsync\"={\r\nenabled=yes\r\nversion=0\r\n}\r\n}\r\n";
        let layout = serde_json::json!([{"category":"Graphics","settings":[{"name":"vsync"}]}]);
        let parsed = fields(source, &layout, &[]).unwrap();
        let edit = |value: &str| Edit {
            revision: source.into(),
            values: BTreeMap::from([("vsync".into(), value.into())]),
        };
        assert_eq!(
            patch(source, &parsed, edit("no")).unwrap(),
            source.replace("yes", "no")
        );
        assert!(patch(source, &parsed, edit("other")).is_err());
        assert_eq!(patch("changed", &parsed, edit("no")).unwrap_err(), CHANGED);
    }
}
