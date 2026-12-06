//! 插件清单解析与校验。
//!
//! `.mslplugin` 根目录的 `manifest.json` 形状在此定义；
//! 校验是纯函数 `validate`，失败原因映射 `PLUGIN_MANIFEST_INVALID` 等稳定错误码。

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::plugins::permission;

/// 一条依赖声明：`version` 是 semver 区间，`optional` 缺失时降级跳过。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Dependency {
    pub id: String,
    pub version: String,
    #[serde(default)]
    pub optional: bool,
}

/// WASM 入口声明。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub wasm: String,
}

/// 插件清单。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub min_launcher_version: String,
    pub entry: Entry,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default)]
    pub dependencies: Vec<Dependency>,
    /// 订阅的事件主题；安装时按 `bus:subscribe` 授权表注册到总线，缺省为空。
    #[serde(default)]
    pub subscribes: Vec<String>,
}

/// 清单校验失败原因，调用方据此返回稳定错误码。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ManifestError {
    InvalidId,
    InvalidVersion,
    InvalidMinLauncherVersion,
    InvalidDependencyVersion(String),
    UnknownPermission(String),
    SelfDependency,
    DuplicateDependency(String),
    LauncherTooOld,
    UnknownTopic(String),
}

/// 校验清单形状。版本串用 `semver::VersionReq` / `Version` 解析，
/// 权限只取白名单，依赖 id 去重且不许自引用。
pub fn validate(manifest: &Manifest, launcher_version: &str) -> Result<(), ManifestError> {
    if !is_reverse_domain(&manifest.id) {
        return Err(ManifestError::InvalidId);
    }
    if semver::Version::parse(&manifest.version).is_err() {
        return Err(ManifestError::InvalidVersion);
    }
    if semver::Version::parse(&manifest.min_launcher_version).is_err() {
        return Err(ManifestError::InvalidMinLauncherVersion);
    }
    let current = semver::Version::parse(launcher_version)
        .map_err(|_| ManifestError::InvalidMinLauncherVersion)?;
    let required = semver::Version::parse(&manifest.min_launcher_version)
        .map_err(|_| ManifestError::InvalidMinLauncherVersion)?;
    if required > current {
        return Err(ManifestError::LauncherTooOld);
    }

    for permission in &manifest.permissions {
        if !permission::is_known_permission(permission) {
            return Err(ManifestError::UnknownPermission(permission.clone()));
        }
    }

    for topic in &manifest.subscribes {
        if !crate::bus::event::ALL_TOPICS.contains(&topic.as_str()) {
            return Err(ManifestError::UnknownTopic(topic.clone()));
        }
    }

    let mut seen = HashSet::new();
    for dependency in &manifest.dependencies {
        if dependency.id == manifest.id {
            return Err(ManifestError::SelfDependency);
        }
        if semver::VersionReq::parse(&dependency.version).is_err() {
            return Err(ManifestError::InvalidDependencyVersion(
                dependency.id.clone(),
            ));
        }
        if !seen.insert(dependency.id.as_str()) {
            return Err(ManifestError::DuplicateDependency(dependency.id.clone()));
        }
    }
    Ok(())
}

/// 反向域名 id：`com.example.sample`，至少两段，每段以字母数字开头结尾、中间允许 `-`。
fn is_reverse_domain(id: &str) -> bool {
    let parts: Vec<&str> = id.split('.').collect();
    parts.len() >= 2
        && parts.iter().all(|part| {
            !part.is_empty()
                && part.chars().next().unwrap().is_ascii_alphanumeric()
                && part.chars().last().unwrap().is_ascii_alphanumeric()
                && part
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Manifest {
        Manifest {
            id: "com.example.sample".into(),
            name: "示例插件".into(),
            version: "1.2.0".into(),
            min_launcher_version: "0.1.0".into(),
            entry: Entry {
                wasm: "plugin.wasm".into(),
            },
            permissions: vec![permission::perm::NETWORK_FETCH.into()],
            dependencies: vec![Dependency {
                id: "com.example.core".into(),
                version: "^1.0.0".into(),
                optional: false,
            }],
            subscribes: Vec::new(),
        }
    }

    #[test]
    fn valid_manifest_passes() {
        assert_eq!(validate(&sample(), "0.2.0"), Ok(()));
    }

    #[test]
    fn unknown_subscribe_topic_is_rejected() {
        let mut m = sample();
        m.subscribes.push("bogus.topic".into());
        assert!(matches!(
            validate(&m, "0.2.0"),
            Err(ManifestError::UnknownTopic(_))
        ));
    }

    #[test]
    fn known_subscribe_topics_pass() {
        let mut m = sample();
        m.subscribes.push(crate::bus::event::APPS_CHANGED.into());
        assert_eq!(validate(&m, "0.2.0"), Ok(()));
    }

    #[test]
    fn invalid_id_is_rejected() {
        let mut m = sample();
        m.id = "sample".into();
        assert_eq!(validate(&m, "0.2.0"), Err(ManifestError::InvalidId));
    }

    #[test]
    fn invalid_semver_is_rejected() {
        let mut m = sample();
        m.version = "one".into();
        assert_eq!(validate(&m, "0.2.0"), Err(ManifestError::InvalidVersion));
    }

    #[test]
    fn unknown_permission_is_rejected() {
        let mut m = sample();
        m.permissions.push("shell:execute".into());
        assert!(matches!(
            validate(&m, "0.2.0"),
            Err(ManifestError::UnknownPermission(_))
        ));
    }

    #[test]
    fn self_dependency_is_rejected() {
        let mut m = sample();
        m.dependencies[0].id = m.id.clone();
        assert_eq!(validate(&m, "0.2.0"), Err(ManifestError::SelfDependency));
    }

    #[test]
    fn duplicate_dependency_is_rejected() {
        let mut m = sample();
        m.dependencies.push(m.dependencies[0].clone());
        assert!(matches!(
            validate(&m, "0.2.0"),
            Err(ManifestError::DuplicateDependency(_))
        ));
    }

    #[test]
    fn launcher_too_old_is_rejected() {
        let mut m = sample();
        m.min_launcher_version = "9.0.0".into();
        assert_eq!(validate(&m, "0.2.0"), Err(ManifestError::LauncherTooOld));
    }

    #[test]
    fn invalid_dependency_range_is_rejected() {
        let mut m = sample();
        m.dependencies[0].version = "not-a-range".into();
        assert!(matches!(
            validate(&m, "0.2.0"),
            Err(ManifestError::InvalidDependencyVersion(_))
        ));
    }
}
