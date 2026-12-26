//! 已安装插件与授权表持久化。
//!
//! `plugins.json` 与 `config.json` / `appearance.json` 同级；缺文件按空表处理，
//! 内容损坏时回落空表并记警告日志（不让坏配置挡住启动）。

use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::plugins::permission::Grant;
use crate::plugins::InstalledPlugin;

/// 授权表与已装插件的持久化形状。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginRegistry {
    #[serde(default)]
    pub installed: Vec<InstalledPlugin>,
    #[serde(default)]
    pub grants: Vec<Grant>,
}

fn registry_path() -> PathBuf {
    crate::domain::config::default_directory().join("plugins.json")
}

/// 载入授权表；缺文件或解析失败时回落空表。
pub fn load() -> PluginRegistry {
    let path = registry_path();
    let Ok(json) = fs::read_to_string(&path) else {
        return PluginRegistry::default();
    };
    match serde_json::from_str::<PluginRegistry>(&json) {
        Ok(registry) => registry,
        Err(e) => {
            crate::logging::warn(
                "plugins",
                &format!("plugins.json 解析失败，按空表处理: {e}"),
            );
            PluginRegistry::default()
        }
    }
}

/// 保存授权表；写失败向上抛，调用方提示「插件安装没存住」。
pub fn save(registry: &PluginRegistry) -> Result<(), String> {
    let path = registry_path();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(registry).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
}

/// 插件私有目录：授权表里路径判定的基准，同时也是解包落点。
pub fn plugin_dir(plugin_id: &str) -> PathBuf {
    crate::domain::config::default_directory()
        .join("plugins")
        .join(plugin_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_registry_serializes_to_empty_lists() {
        let registry = PluginRegistry::default();
        let json = serde_json::to_string(&registry).unwrap();
        let parsed: PluginRegistry = serde_json::from_str(&json).unwrap();
        assert!(parsed.installed.is_empty());
        assert!(parsed.grants.is_empty());
    }

    #[test]
    fn round_trip_preserves_grants() {
        let registry = PluginRegistry {
            installed: vec![InstalledPlugin {
                id: "com.example.sample".into(),
                name: "示例".into(),
                version: "1.0.0".into(),
                granted_permissions: vec!["network:fetch".into()],
                enabled: false,
            }],
            grants: vec![Grant {
                plugin_id: "com.example.sample".into(),
                permissions: vec!["network:fetch".into()],
            }],
        };
        let json = serde_json::to_string(&registry).unwrap();
        let parsed: PluginRegistry = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.installed.len(), 1);
        assert!(!parsed.installed[0].enabled);
        assert_eq!(parsed.grants[0].plugin_id, "com.example.sample");
    }

    #[test]
    fn legacy_registry_entries_are_enabled_by_default() {
        let parsed: PluginRegistry = serde_json::from_str(
            r#"{"installed":[{"id":"com.example.sample","name":"示例","version":"1.0.0","grantedPermissions":[]}]}"#,
        )
        .unwrap();
        assert!(parsed.installed[0].enabled);
    }

    #[test]
    fn corrupted_json_falls_back_to_empty() {
        let parsed: Result<PluginRegistry, _> = serde_json::from_str("{ broken");
        assert!(parsed.is_err());
    }
}
