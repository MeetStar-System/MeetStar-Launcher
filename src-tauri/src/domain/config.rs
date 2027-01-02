//! 配置持久化：应用列表与外观设置，存放在 `%LOCALAPPDATA%\MeetStar-Launcher\`（macOS 为
//! `~/Library/Application Support/MeetStar-Launcher/`）。路径解析由本模块集中提供，
//! `logging/` 与 `commands/account.rs` 都复用它，避免多套数据目录约定。
//!
//! - `config.json` 首次运行自动创建空数组；
//! - `appearance.json` 缺席、损坏或不是对象时一律回落默认值——外观读不出来不该阻止启动；
//! - 保存失败向上抛错，界面要能告出「设置没存住」而不是静默丢失。

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::models::{AppearanceSettings, LauncherApp};

const CONFIG_FILE: &str = "config.json";
const APPEARANCE_FILE: &str = "appearance.json";

/// 设置文件的读写与配置文件同级：同一目录打包备份才有意义。
pub fn default_directory() -> PathBuf {
    // LOCALAPPDATA 在 Windows 上由环境变量给出；非 Windows 按平台惯例用用户数据目录。
    #[cfg(target_os = "windows")]
    {
        let base = std::env::var("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|_| dirs_home().join("AppData").join("Local"));
        base.join("MeetStar-Launcher")
    }
    #[cfg(target_os = "macos")]
    {
        dirs_home()
            .join("Library")
            .join("Application Support")
            .join("MeetStar-Launcher")
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        compile_error!("仅支持 Windows 与 macOS");
    }
}

fn dirs_home() -> PathBuf {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .expect("无法定位用户主目录（HOME/USERPROFILE 均缺失）")
}

fn config_file_path() -> PathBuf {
    default_directory().join(CONFIG_FILE)
}

fn appearance_file_path() -> PathBuf {
    default_directory().join(APPEARANCE_FILE)
}

/// 配置文件完整路径（供设置页展示与「打开目录」定位）。
pub fn config_file_path_for_display() -> String {
    config_file_path().to_string_lossy().into_owned()
}

/// 加载应用列表；配置不存在时创建默认空配置。
pub fn load_apps() -> Result<Vec<LauncherApp>, String> {
    let path = config_file_path();
    if !path.exists() {
        save_apps(&[])?;
        return Ok(Vec::new());
    }

    let json = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&json).map_err(|e| e.to_string())
}

static MIGRATION_ERROR: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);
/// 加载失败时禁止后续自动扫描覆盖原件。
pub(crate) fn load_migrated_apps() -> Result<Vec<LauncherApp>, String> {
    let path = config_file_path();
    let result = match path.try_exists() {
        Ok(true) => super::instances::migrate(&path),
        Ok(false) => Ok(Vec::new()),
        Err(e) => Err(e.to_string()),
    };
    *MIGRATION_ERROR.lock().unwrap() = result.as_ref().err().cloned();
    result
}
/// 迁移失败由列表读取报告。
pub(crate) fn ensure_ready() -> Result<(), String> {
    if let Some(reason) = MIGRATION_ERROR.lock().unwrap().as_ref() {
        return Err(format!("CONFIG_IO: {reason}"));
    }
    Ok(())
}
/// 保存应用列表。
pub fn save_apps(apps: &[LauncherApp]) -> Result<(), String> {
    ensure_ready()?;
    let json = serde_json::to_string(apps).map_err(|e| e.to_string())?;
    persist(&config_file_path(), &json)
}

fn read_fields(
    path: &std::path::Path,
) -> Result<serde_json::Map<String, serde_json::Value>, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Default::default()),
        Err(error) => Err(error.to_string()),
    }
}

fn load_settings(path: &PathBuf) -> Result<AppearanceSettings, String> {
    let mut fields = read_fields(path)?;
    let mut settings: AppearanceSettings =
        serde_json::from_value(serde_json::Value::Object(fields.clone()))
            .map_err(|e| e.to_string())?;
    let defaults = AppearanceSettings::default();
    crate::commands::normalize::window(&mut settings, &defaults.window_frame);
    let count = fields.len();
    if let serde_json::Value::Object(values) =
        serde_json::to_value(defaults).map_err(|e| e.to_string())?
    {
        for (key, value) in values {
            fields.entry(key).or_insert(value);
        }
    }
    if fields.len() != count {
        let json = serde_json::to_string(&fields).map_err(|e| e.to_string())?;
        if let Err(error) = persist(path, &json) {
            crate::logging::warn("appearance", &format!("补全设置失败：{error}"));
        }
    }
    Ok(settings)
}

/// 缺项按默认值补写。读取失败时保留原文件，记录错误并用默认设置启动。
pub fn load_appearance() -> AppearanceSettings {
    load_settings(&appearance_file_path()).unwrap_or_else(|error| {
        crate::logging::warn("appearance", &format!("读取设置失败：{error}"));
        AppearanceSettings::default()
    })
}

/// 只更新宿主管理的字段，读取原文件失败时返回错误，避免覆盖损坏的配置。
pub fn save_appearance(settings: &AppearanceSettings) -> Result<(), String> {
    save_settings(&appearance_file_path(), settings)
}

fn save_settings(path: &Path, settings: &AppearanceSettings) -> Result<(), String> {
    let mut fields = read_fields(path)?;
    serde_json::from_value::<AppearanceSettings>(serde_json::Value::Object(fields.clone()))
        .map_err(|e| e.to_string())?;
    if let serde_json::Value::Object(values) =
        serde_json::to_value(settings).map_err(|e| e.to_string())?
    {
        fields.extend(values);
    }
    let json = serde_json::to_string(&fields).map_err(|e| e.to_string())?;
    // 模式与副本摘要必须一起落盘，失败时保留原配置。
    super::mods::atomic_write(path, json.as_bytes()).map_err(|e| e.to_string())
}

#[test]
fn append_missing_fields_without_replacing_user_values() {
    let path = std::env::temp_dir().join(format!("meetstar-settings-{}.json", std::process::id()));
    fs::write(
        &path,
        r#"{"windowRadius":0,"customKey":true,"theme":"dark"}"#,
    )
    .unwrap();
    let mut settings = load_settings(&path).unwrap();
    let fields = read_fields(&path).unwrap();
    assert_eq!(fields["theme"], "dark");
    assert_eq!(fields["windowRadius"], 0);
    assert!(fields.contains_key("windowFrame"));
    assert_eq!(fields["customKey"], true);
    let complete = serde_json::to_string_pretty(&fields).unwrap();
    fs::write(&path, &complete).unwrap();
    load_settings(&path).unwrap();
    assert_eq!(fs::read_to_string(&path).unwrap(), complete);
    settings.window_radius = 15;
    save_settings(&path, &settings).unwrap();
    assert_eq!(read_fields(&path).unwrap()["customKey"], true);
    assert_eq!(load_settings(&path).unwrap().window_radius, 15);
    fs::write(&path, "{").unwrap();
    assert!(load_settings(&path).is_err());
    assert!(save_settings(&path, &settings).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "{");
    fs::remove_file(path).unwrap();
}

fn persist(path: &PathBuf, json: &str) -> Result<(), String> {
    let dir = path
        .parent()
        .ok_or_else(|| format!("配置目录无效: {}", path.display()))?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    super::mods::atomic_write(path, json.as_bytes()).map_err(|e| e.to_string())
}

/// 反序列化兜底用的空结构；`#[serde(default)]` 让缺字段回落默认值。
#[allow(dead_code)]
fn _serde_default_check<T: for<'de> Deserialize<'de> + Serialize>(_v: &T) {}
