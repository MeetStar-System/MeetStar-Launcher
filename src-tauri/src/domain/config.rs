//! 配置持久化：应用列表与外观设置，存放在 `%LOCALAPPDATA%\MeetStar-Launcher\`（macOS 为
//! `~/Library/Application Support/MeetStar-Launcher/`）。路径解析由本模块集中提供，
//! `logging/` 与 `commands/account.rs` 都复用它，避免多套数据目录约定。
//!
//! - `config.json` 首次运行自动创建空数组；
//! - `appearance.json` 缺席、损坏或不是对象时一律回落默认值——外观读不出来不该阻止启动；
//! - 保存失败向上抛错，界面要能告出「设置没存住」而不是静默丢失。

use std::fs;
use std::path::PathBuf;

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

/// 保存应用列表。
pub fn save_apps(apps: &[LauncherApp]) -> Result<(), String> {
    let json = serde_json::to_string(apps).map_err(|e| e.to_string())?;
    persist(&config_file_path(), &json)
}

/// 读设置。文件缺席、损坏或被别的东西改成非对象时一律回落到默认值。
pub fn load_appearance() -> AppearanceSettings {
    let path = appearance_file_path();
    let Ok(json) = fs::read_to_string(&path) else {
        return AppearanceSettings::default();
    };
    // 反序列化到 Result 再回落：partial 解析也要整体放弃，保持「要么全对要么默认」
    serde_json::from_str::<AppearanceSettings>(&json).unwrap_or_default()
}

/// 保存设置。写失败向上抛：界面要能告出「设置没存住」而不是静默丢失。
pub fn save_appearance(settings: &AppearanceSettings) -> Result<(), String> {
    let json = serde_json::to_string(settings).map_err(|e| e.to_string())?;
    persist(&appearance_file_path(), &json)
}

fn persist(path: &PathBuf, json: &str) -> Result<(), String> {
    let dir = path
        .parent()
        .ok_or_else(|| format!("配置目录无效: {}", path.display()))?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}

/// 反序列化兜底用的空结构；`#[serde(default)]` 让缺字段回落默认值。
#[allow(dead_code)]
fn _serde_default_check<T: for<'de> Deserialize<'de> + Serialize>(_v: &T) {}
