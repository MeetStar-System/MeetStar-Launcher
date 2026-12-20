//! Steam 安装位置、库列表与 appmanifest 的共享读取。
//!
//! 游戏探测和库背景图都要先定位 Steam，再解析同一批 manifest，路径规则只留这一份。
//!
//! 平台差异：注册表读取（`winreg`）只在 Windows 上存在；macOS 走固定路径
//! `~/Library/Application Support/Steam`。

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

/// appmanifest 里探测与壁纸解析共用的字段；install_dir 已解析成绝对目录。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamManifest {
    pub app_id: u32,
    pub name: String,
    pub install_dir_name: String,
    pub install_dir: String,
}

/// 注册表拿 Steam 主目录，再从 libraryfolders.vdf 补齐其余库；读不到时退回主目录本身。
pub fn libraries() -> Vec<PathBuf> {
    let mut libraries = Vec::new();
    let steam_path = read_steam_path();
    let Some(steam_path) = steam_path else {
        return libraries;
    };

    libraries.push(steam_path.clone());

    let vdf = steam_path.join("steamapps").join("libraryfolders.vdf");
    let Ok(text) = fs::read_to_string(&vdf) else {
        // libraryfolders.vdf 读不了（占用/权限）就只用主库，调用方降级但不失败
        return libraries;
    };

    let mut seen: HashSet<String> = HashSet::new();
    seen.insert(steam_path.to_string_lossy().to_lowercase());
    for (_, segment) in regex_find_all(&text, r#""path"\s+"([^"]+)""#) {
        let path = segment.replace("\\\\", "\\");
        let key = path.to_lowercase();
        if Path::new(&path).exists() && seen.insert(key) {
            libraries.push(PathBuf::from(path));
        }
    }

    libraries
}

/// Steam 主目录。Windows 读注册表两个候选；macOS 用固定路径。
pub fn read_steam_path() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
        use winreg::RegKey;

        // 必须先 open_subkey：直接把 @"Software\Valve\Steam" 当值名传进去会永远读到 null
        // （这正是 Steam 探测此前拿不到库的原因）
        let candidates = [
            (HKEY_CURRENT_USER, r"Software\Valve\Steam", "SteamPath"),
            (
                HKEY_LOCAL_MACHINE,
                r"SOFTWARE\WOW6432Node\Valve\Steam",
                "InstallPath",
            ),
        ];

        for (hive, subkey, value) in candidates {
            let Ok(key) = RegKey::predef(hive).open_subkey(subkey) else {
                continue;
            };
            let Ok(path) = key.get_value::<String, _>(value) else {
                continue;
            };
            if path.trim().is_empty() {
                continue;
            }
            return Some(PathBuf::from(path.replace('/', "\\")));
        }
        None
    }
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var_os("HOME").map(PathBuf::from)?;
        let path = home
            .join("Library")
            .join("Application Support")
            .join("Steam");
        if path.is_dir() {
            Some(path)
        } else {
            None
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        compile_error!("仅支持 Windows 与 macOS");
    }
}

/// 按可执行文件路径反查 Steam AppId。多库、多 manifest 命中时取最长的安装目录，
/// 避免父目录（例如合集安装包）把子游戏认错。路径不在任何已安装游戏目录下时返回 0。
pub fn resolve_app_id(executable_path: &str) -> u32 {
    let Ok(full_path) = fs::canonicalize(executable_path) else {
        return 0;
    };
    let full_path = full_path.to_string_lossy().to_lowercase();

    let mut best_app_id = 0u32;
    let mut best_length: usize = 0;

    for library in libraries() {
        for manifest in manifests(&library) {
            let Ok(install_root) = fs::canonicalize(&manifest.install_dir) else {
                continue;
            };
            let mut install_root = install_root.to_string_lossy().to_lowercase();
            if !install_root.ends_with(std::path::MAIN_SEPARATOR) {
                install_root.push(std::path::MAIN_SEPARATOR);
            }

            if install_root.len() > best_length && full_path.starts_with(&install_root) {
                best_length = install_root.len();
                best_app_id = manifest.app_id;
            }
        }
    }

    best_app_id
}

pub fn find_install_dir(library: &Path, app_id: u32) -> Option<String> {
    let manifest_path = library
        .join("steamapps")
        .join(format!("appmanifest_{app_id}.acf"));
    let text = fs::read_to_string(&manifest_path).ok()?;
    let (_, installdir) = regex_first(&text, "installdir")?;
    let dir = library.join("steamapps").join("common").join(&installdir);
    if dir.is_dir() {
        Some(dir.to_string_lossy().into_owned())
    } else {
        None
    }
}

/// 枚举库里所有 appmanifest。单个清单读失败（占用、权限、损坏）只丢这一条，
/// 整个库照常扫完——一个坏 manifest 不该让调用方整体失败。
pub fn manifests(library: &Path) -> Vec<SteamManifest> {
    let mut result = Vec::new();
    let steam_apps = library.join("steamapps");

    let Ok(entries) = fs::read_dir(&steam_apps) else {
        return result;
    };

    for entry in entries.flatten() {
        let file_name = entry.file_name();
        let file_name = file_name.to_string_lossy();
        if !file_name.starts_with("appmanifest_") || !file_name.ends_with(".acf") {
            continue;
        }
        if let Some(manifest) = read_manifest(&steam_apps, &entry.path()) {
            result.push(manifest);
        }
    }

    result
}

fn read_manifest(steam_apps: &Path, manifest_path: &Path) -> Option<SteamManifest> {
    let text = fs::read_to_string(manifest_path).ok()?;

    let (_, install_dir_name) = regex_first(&text, "installdir")?;
    let install_dir = steam_apps.join("common").join(&install_dir_name);
    if !install_dir.is_dir() {
        return None;
    }

    let app_id = regex_first(&text, "appid")
        .and_then(|(_, v)| v.parse().ok())
        .unwrap_or(0);
    let name = regex_first(&text, "name")
        .map(|(_, v)| v)
        .unwrap_or_default();

    Some(SteamManifest {
        app_id,
        name,
        install_dir_name,
        install_dir: install_dir.to_string_lossy().into_owned(),
    })
}

/// 极简正则替代：本crate不引入 regex 依赖（体积敏感），只处理
/// `"key"\s+"value"` 形态——VDF 键值对总是这个形状。
fn regex_first(text: &str, key: &str) -> Option<(usize, String)> {
    let needle = format!("\"{key}\"");
    let idx = text.find(&needle)?;
    let after = &text[idx + needle.len()..];
    // \s+ 后必须紧跟引号包住的值
    let after_trimmed = after.trim_start();
    if !after_trimmed.starts_with('"') {
        return None;
    }
    let value_part = &after_trimmed[1..];
    let end = value_part.find('"')?;
    Some((idx, value_part[..end].to_string()))
}

fn regex_find_all<'a>(text: &'a str, _pattern: &str) -> Vec<(usize, String)> {
    // 同 regex_first 的约束：只支持 `"path"\s+"..."` 形态
    let needle = "\"path\"";
    let mut results = Vec::new();
    let mut offset = 0usize;
    while let Some(found) = text[offset..].find(needle) {
        let idx = offset + found;
        let after = &text[idx + needle.len()..];
        let after_trimmed = after.trim_start();
        if after_trimmed.starts_with('"') {
            let value_part = &after_trimmed[1..];
            if let Some(end) = value_part.find('"') {
                results.push((idx, value_part[..end].to_string()));
            }
        }
        offset = idx + needle.len();
    }
    results
}
