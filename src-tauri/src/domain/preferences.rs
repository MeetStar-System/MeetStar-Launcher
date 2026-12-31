//! 读取当前配置目录的 pdx_settings.txt，共用模式允许写入。仅处理已存在的标准分行字段，未知行按原字节保留。
//! 游戏目录的布局仅用于筛选选项，不接受前端提供的路径或任意配置键。

use super::mods;
#[cfg(test)]
use super::mods::Kind;
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fs, io::Read, path::Path};

const INVALID: &str = "GAME_SETTINGS_INVALID:";
const CHANGED: &str = "GAME_SETTINGS_CHANGED:";
const LIMIT: u64 = 256 * 1024;
fn io_error(e: impl std::fmt::Display) -> String {
    format!("GAME_SETTINGS_IO: {e}")
}

const ARGUMENT: &str = "GAME_SETTINGS_ARGUMENT:";

/// 独立选项只能来自宿主验证过的固定映射，禁止把配置值拼接成命令行。
pub(crate) struct VerifiedOption {
    key: &'static str,
    value: &'static str,
    argument: &'static str,
}

/// 仅当对应平台、游戏版本和字段已实机验证时加入映射，当前没有已验证参数。
pub(crate) fn verified_options(_exe: &Path) -> &'static [VerifiedOption] {
    &[]
}

/// 未验证的覆盖或已有同类参数会阻止启动，调用方提示检查游戏设置。
pub(crate) fn append_arguments(
    arguments: &mut Vec<String>,
    overrides: &BTreeMap<String, String>,
    rules: &[VerifiedOption],
) -> Result<(), String> {
    for (key, value) in overrides {
        // 调试模式选择官启已有的启动项，不属于显示设置参数。
        if key == "debugMode" && matches!(value.as_str(), "on" | "off") {
            continue;
        }
        let rule = rules
            .iter()
            .find(|r| r.key == key && r.value == value)
            .ok_or(ARGUMENT)?;
        if arguments
            .iter()
            .flat_map(|arg| arg.split_whitespace())
            .any(|token| {
                rules.iter().any(|r| {
                    r.key == key
                        && token
                            .trim_matches('"')
                            .split('=')
                            .next()
                            .unwrap_or_default()
                            .eq_ignore_ascii_case(r.argument.split('=').next().unwrap_or_default())
                })
            })
        {
            return Err(ARGUMENT.into());
        }
        arguments.push(rule.argument.into());
    }
    Ok(())
}

/// 保存请求携带打开对话框时的原文，用于检测外部修改。
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Edit {
    revision: String,
    values: BTreeMap<String, String>,
    expected_overrides: Option<BTreeMap<String, String>>,
    #[serde(default)]
    override_changes: BTreeMap<String, Option<String>>,
}
/// 官启设置原文与可编辑字段，原文只用于回传校验。
#[derive(Serialize)]
pub struct Preferences {
    #[serde(rename = "debugSupported")]
    debug_supported: bool,
    revision: String,
    fields: Vec<Field>,
    pub(crate) overrides: BTreeMap<String, String>,
    #[serde(skip)]
    pub(crate) shared_written: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Field {
    key: String,
    value: String,
    options: Vec<(String, String)>,
    independent_options: Vec<(String, String)>,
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
    let mut pending = None;
    let mut result = Vec::<Field>::new();
    let mut offset = 0;
    for raw in text.split_inclusive('\n') {
        let start = offset;
        offset += raw.len();
        let line = raw.trim_start_matches('\u{feff}').trim();
        // 部分游戏将左花括号单独写在下一行，保留原始字节偏移供局部替换。
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if line == "{" {
            stack.push(pending.take().ok_or(INVALID)?);
            continue;
        }
        pending = None;
        if line == "}" {
            stack.pop().ok_or(INVALID)?;
            continue;
        }
        let Some((left, right)) = line.split_once('=') else {
            continue;
        };
        let key = left.trim().trim_matches('"');
        let right = right.trim();
        if right.is_empty() {
            pending = Some(key);
            continue;
        }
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
            independent_options: Vec::new(),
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
pub(crate) fn access(
    exe: &Path,
    dir: &Path,
    monitors: &[String],
    edit: Option<Edit>,
    overrides: &BTreeMap<String, String>,
    rules: &[VerifiedOption],
) -> Result<Option<Preferences>, String> {
    let path = dir.join("pdx_settings.txt");
    let debug_supported = super::launcher::supports_debug(exe);
    let (mut text, layout, mut parsed) = match (
        read(&path)?,
        read(&exe.parent().ok_or(INVALID)?.join("settings-layout.json"))?,
    ) {
        (Some(text), Some(layout)) => {
            let layout =
                serde_json::from_str(layout.trim_start_matches('\u{feff}')).map_err(|_| INVALID)?;
            let parsed = fields(&text, &layout, monitors)?;
            (text, layout, parsed)
        }
        _ if debug_supported || overrides.contains_key("debugMode") => {
            (String::new(), serde_json::Value::Null, vec![])
        }
        _ => return Ok(None),
    };
    let mut next_overrides = overrides.clone();
    let mut shared_written = false;
    if let Some(edit) = edit {
        if edit
            .expected_overrides
            .as_ref()
            .is_some_and(|expected| expected != overrides)
            || (!edit.override_changes.is_empty() && edit.expected_overrides.is_none())
        {
            return Err(CHANGED.into());
        }
        for (key, change) in &edit.override_changes {
            if edit.values.contains_key(key) {
                return Err(INVALID.into());
            }
            if key == "debugMode" {
                match change.as_deref() {
                    Some(value @ ("on" | "off")) if debug_supported => {
                        next_overrides.insert(key.clone(), value.into());
                    }
                    None => {
                        next_overrides.remove(key);
                    }
                    _ => return Err(ARGUMENT.into()),
                }
                continue;
            }
            if let Some(value) = change {
                if !rules.iter().any(|r| r.key == key && r.value == value)
                    || !parsed
                        .iter()
                        .any(|f| f.key == *key && f.options.iter().any(|(v, _)| v == value))
                {
                    return Err(ARGUMENT.into());
                }
                next_overrides.insert(key.clone(), value.clone());
            } else if next_overrides.remove(key).is_none() {
                return Err(INVALID.into());
            }
        }
        if edit.values.keys().any(|key| overrides.contains_key(key)) {
            return Err(INVALID.into());
        }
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
            shared_written = true;
            text = next;
        }
    }
    for field in &mut parsed {
        field.independent_options = field
            .options
            .iter()
            .filter(|(value, _)| rules.iter().any(|r| r.key == field.key && r.value == value))
            .cloned()
            .collect();
    }
    parsed.sort_by_key(|field| match field.key.as_str() {
        "renderer" => 0,
        "display_index" => 1,
        _ => 2,
    });
    Ok(Some(Preferences {
        debug_supported,
        overrides: next_overrides,
        shared_written,
        revision: text,
        fields: parsed,
    }))
}

#[cfg(test)]
mod tests {
    #[test]
    fn debug_selection_without_display_settings() {
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("hoi4.exe");
        fs::write(&exe, "").unwrap();
        let file = dir.path().join("launcher-settings.json");
        let text = r#"{"exePath":"./hoi4.exe","alternativeExecutables":[{"exePath":"hoi4.exe","exeArgs":["-debug_mode"]}]}"#;
        fs::write(&file, text).unwrap();
        let save = |old: &BTreeMap<String, String>, next: Option<&str>| {
            let edit = Edit {
                expected_overrides: Some(old.clone()),
                override_changes: BTreeMap::from([("debugMode".into(), next.map(str::to_owned))]),
                ..Default::default()
            };
            access(&exe, dir.path(), &[], Some(edit), old, &[])
        };
        let old = BTreeMap::new();
        assert!(save(&old, Some("-invalid")).is_err());
        let prefs = save(&old, Some("off")).unwrap().unwrap();
        assert!(prefs.debug_supported);
        assert_eq!(prefs.overrides["debugMode"], "off");
        assert!(save(&prefs.overrides, None)
            .unwrap()
            .unwrap()
            .overrides
            .is_empty());
        assert_eq!(fs::read_to_string(file).unwrap(), text);
        assert!(!dir.path().join("pdx_settings.txt").exists());
    }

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
        let load = |edit| {
            access(&exe, &dir, &[], edit, &BTreeMap::new(), &[])
                .unwrap()
                .unwrap()
        };
        let prefs = load(None);
        assert_eq!(prefs.fields.len(), 1);
        let updated = load(Some(Edit {
            revision: prefs.revision,
            values: BTreeMap::from([("renderer".into(), "opengl".into())]),
            ..Default::default()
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
            access(exe, &copy_dir, &["1".into()], edit, &BTreeMap::new(), &[])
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
            ..Default::default()
        }));
        assert_ne!(updated.revision, original.revision);
        assert_eq!(
            load(Some(Edit {
                revision: updated.revision,
                values: BTreeMap::from([("display_mode".into(), mode.value.clone())]),
                ..Default::default()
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
            ..Default::default()
        };
        assert_eq!(
            patch(source, &parsed, edit("no")).unwrap(),
            source.replace("yes", "no")
        );
        assert!(patch(source, &parsed, edit("other")).is_err());
        assert_eq!(patch("changed", &parsed, edit("no")).unwrap_err(), CHANGED);
    }

    #[test]
    fn split_braces_and_first_monitor_only() {
        let text = "\u{feff}Graphics=\r\n{\r\ndisplay_index=\r\n{\r\nvalue=0\r\n}\r\n}\r\n";
        let layout = serde_json::json!([{"category":"Graphics","settings":[{"name":"display_index","providerArgs":{"variant":"onlyFirst"}}]}]);
        let parsed = fields(text, &layout, &["Main".into(), "Other".into()]).unwrap();
        assert_eq!(parsed[0].options, vec![("0".into(), "Main".into())]);
        assert!(patch(
            text,
            &parsed,
            Edit {
                revision: text.into(),
                values: BTreeMap::from([("display_index".into(), "1".into())]),
                ..Default::default()
            }
        )
        .is_err());
        assert!(fields(&text[..text.len() - 3], &layout, &[]).is_err());
    }

    #[test]
    fn independent_edits_do_not_touch_shared_file() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let exe = root.join("hoi4.exe");
        let dir = root.join("Paradox Interactive/Hearts of Iron IV");
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("pdx_settings.txt");
        let source = "Graphics={\nrenderer={\nvalue=one\n}\n}\n";
        fs::write(&file, source).unwrap();
        fs::write(root.join("settings-layout.json"),r#"[{"category":"Graphics","settings":[{"name":"renderer","options":[{"value":"one"},{"value":"two"}]}]}]"#).unwrap();
        let rules = [VerifiedOption {
            key: "renderer",
            value: "two",
            argument: "--fixture=two",
        }];
        let change = || Edit {
            revision: source.into(),
            expected_overrides: Some(BTreeMap::new()),
            override_changes: BTreeMap::from([("renderer".into(), Some("two".into()))]),
            ..Default::default()
        };
        assert!(
            matches!(access(&exe,&dir,&[],Some(change()),&BTreeMap::new(),&[]),Err(e) if e==ARGUMENT)
        );
        let saved = access(&exe, &dir, &[], Some(change()), &BTreeMap::new(), &rules)
            .unwrap()
            .unwrap();
        assert_eq!(saved.overrides["renderer"], "two");
        assert!(
            matches!(access(&exe,&dir,&[],Some(change()),&saved.overrides,&rules),Err(e) if e==CHANGED)
        );
        let mut args = vec![];
        append_arguments(&mut args, &saved.overrides, &rules).unwrap();
        assert_eq!(args, ["--fixture=two"]);
        assert!(append_arguments(
            &mut vec!["--other --fixture=one".into()],
            &saved.overrides,
            &rules
        )
        .is_err());
        assert!(append_arguments(&mut vec![], &saved.overrides, &[]).is_err());
        let reset = Edit {
            revision: source.into(),
            expected_overrides: Some(saved.overrides.clone()),
            override_changes: BTreeMap::from([("renderer".into(), None)]),
            ..Default::default()
        };
        let shared = access(&exe, &dir, &[], Some(reset), &saved.overrides, &[])
            .unwrap()
            .unwrap();
        assert!(shared.overrides.is_empty());
        assert_eq!(fs::read_to_string(file).unwrap(), source);
        assert!(!dir.join("pdx_settings.txt.msl.bak").exists());
    }
}
