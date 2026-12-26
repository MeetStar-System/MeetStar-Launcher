//! 插件安装编排：两段式安装、启停、列表、卸载与调用。
//!
//! prepare 阶段解包到临时目录并校验清单与依赖，把预览返回给对话框；
//! confirm 阶段在用户同意后才写入 `plugins.json` 与插件私有目录，
//! 拒绝路径不产生任何落盘记录。运行期调用经 `runtime.rs` 与授权表校验。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::plugins::dependency::{self, DependencyError, InstalledRef};
use crate::plugins::manifest::{self, Manifest, ManifestError};
use crate::plugins::package::{self, PackageError};
use crate::plugins::permission::{self, Grant};
use crate::plugins::registry::{self};
use crate::plugins::runtime::{self, RuntimeError};
use crate::plugins::{InstallPreview, InstalledPlugin};

/// 宿主版本，与 `Cargo.toml` 的 `version` 一致；清单校验用它比较 `minLauncherVersion`。
pub const LAUNCHER_VERSION: &str = env!("CARGO_PKG_VERSION");

/// 待确认安装的暂存记录；进程内保存，确认或拒绝后清除。
static PENDING: Mutex<Option<PendingInstall>> = Mutex::new(None);

#[derive(Debug, Clone)]
struct PendingInstall {
    manifest: Manifest,
    temp_dir: PathBuf,
    wasm_bytes: Vec<u8>,
    /// 清单声明的入口文件（相对 temp_dir）；已单独写成 plugin.wasm，复制时跳过。
    entry_relative: PathBuf,
    /// 解包出的文件清单（相对 temp_dir），确认安装时原样复制到私有目录。
    files: Vec<PathBuf>,
    /// 缺失的必选依赖；非空时预览照常返回给对话框，但 confirm 阻断落盘。
    missing_required: Vec<String>,
}

/// 编排失败原因 → 稳定错误码。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ServiceError {
    Package(PackageError),
    Manifest(ManifestError),
    Dependency(DependencyError),
    AlreadyInstalled,
    NotFound,
    Disabled,
    UserRejected,
    NoPending,
    /// 预览里有缺失的必选依赖；用户点确认时阻断落盘。
    MissingRequired(Vec<String>),
    Runtime(RuntimeError),
    Io(String),
}

impl ServiceError {
    /// 转成前端按码分支的错误串前缀。
    pub fn code(&self) -> &'static str {
        match self {
            ServiceError::Package(_) => "PLUGIN_PACKAGE_INVALID",
            ServiceError::Manifest(ManifestError::LauncherTooOld) => "PLUGIN_LAUNCHER_VERSION",
            ServiceError::Manifest(_) => "PLUGIN_MANIFEST_INVALID",
            ServiceError::Dependency(DependencyError::Conflict(_)) => "PLUGIN_DEPENDENCY_CONFLICT",
            ServiceError::Dependency(DependencyError::Cycle) => "PLUGIN_DEPENDENCY_CYCLE",
            ServiceError::AlreadyInstalled => "PLUGIN_ALREADY_INSTALLED",
            ServiceError::NotFound => "PLUGIN_NOT_FOUND",
            ServiceError::Disabled => "PLUGIN_DISABLED",
            ServiceError::UserRejected => "PLUGIN_USER_REJECTED",
            ServiceError::NoPending => "PLUGIN_MANIFEST_INVALID",
            ServiceError::MissingRequired(_) => "PLUGIN_DEPENDENCY_MISSING",
            ServiceError::Runtime(_) => "PLUGIN_WASM_FAILED",
            ServiceError::Io(_) => "PLUGIN_PACKAGE_INVALID",
        }
    }
}

impl From<PackageError> for ServiceError {
    fn from(error: PackageError) -> Self {
        ServiceError::Package(error)
    }
}

impl From<ManifestError> for ServiceError {
    fn from(error: ManifestError) -> Self {
        ServiceError::Manifest(error)
    }
}

impl From<DependencyError> for ServiceError {
    fn from(error: DependencyError) -> Self {
        ServiceError::Dependency(error)
    }
}

impl From<RuntimeError> for ServiceError {
    fn from(error: RuntimeError) -> Self {
        ServiceError::Runtime(error)
    }
}

/// 准备安装：解包到临时目录，校验清单与依赖，返回预览。
/// 此阶段不写 `plugins.json`，也不复制插件文件到私有目录。
pub fn prepare(package_path: &Path) -> Result<InstallPreview, ServiceError> {
    let temp_dir = std::env::temp_dir().join(format!(
        "msl-plugin-prepare-{}-{}",
        std::process::id(),
        chrono::Local::now().format("%Y%m%d-%H%M%S-%3f")
    ));
    fs::create_dir_all(&temp_dir).map_err(|e| ServiceError::Io(e.to_string()))?;
    let extracted = package::extract(package_path, &temp_dir)?;
    manifest::validate(&extracted.manifest, LAUNCHER_VERSION)?;

    let registry = registry::load();
    if registry
        .installed
        .iter()
        .any(|item| item.id == extracted.manifest.id && item.version == extracted.manifest.version)
    {
        return Err(ServiceError::AlreadyInstalled);
    }

    let installed: Vec<InstalledRef> = registry
        .installed
        .iter()
        .map(|item| InstalledRef {
            id: item.id.clone(),
            version: item.version.clone(),
        })
        .collect();
    let edges = dependency::installed_edges(&installed, registry::plugin_dir);
    let resolution = dependency::resolve(
        &extracted.manifest.id,
        &installed,
        &extracted.manifest.dependencies,
        &edges,
    )?;
    let missing = resolution.missing_required.clone();

    let preview = InstallPreview {
        id: extracted.manifest.id.clone(),
        name: extracted.manifest.name.clone(),
        version: extracted.manifest.version.clone(),
        permissions: extracted.manifest.permissions.clone(),
        dependencies: extracted.manifest.dependencies.clone(),
        subscribes: extracted.manifest.subscribes.clone(),
        resolved_order: resolution.order,
        missing_required: missing.clone(),
        skipped_optional: resolution.skipped_optional,
    };
    let pending = PendingInstall {
        manifest: extracted.manifest,
        temp_dir,
        wasm_bytes: extracted.wasm_bytes,
        entry_relative: extracted.entry_relative,
        files: extracted.files,
        missing_required: missing,
    };
    *PENDING.lock().unwrap_or_else(|e| e.into_inner()) = Some(pending);
    Ok(preview)
}

/// 用户拒绝安装：清理暂存并返回 `PLUGIN_USER_REJECTED`，磁盘授权表保持原样。
pub fn reject() -> Result<(), ServiceError> {
    let pending = take_pending()?;
    let _ = fs::remove_dir_all(&pending.temp_dir);
    Err(ServiceError::UserRejected)
}

/// 用户同意并安装：写入授权表、复制文件到私有目录、发布 `plugin.installed`。
///
/// 缺必选依赖的预览仍可确认——用户可能想先看完依赖再决定，确认时才阻断。
/// 阻断时**不取走**暂存记录：对话框还开着，用户仍可以取消（`reject` 要能清掉
/// 那份临时目录），所以先看后取，取走只发生在真正落盘的那一刻。
pub fn confirm(granted_permissions: Vec<String>) -> Result<InstalledPlugin, ServiceError> {
    let missing = pending_missing_required()?;
    if !missing.is_empty() {
        return Err(ServiceError::MissingRequired(missing));
    }
    let pending = take_pending()?;
    for permission in &granted_permissions {
        if !permission::is_known_permission(permission) {
            return Err(ServiceError::Manifest(ManifestError::UnknownPermission(
                permission.clone(),
            )));
        }
    }
    // 只授予清单声明过的权限：对话框勾选结果由宿主按清单收敛，避免越权写入
    let granted: Vec<String> = granted_permissions
        .into_iter()
        .filter(|p| pending.manifest.permissions.contains(p))
        .collect();

    let plugin_dir = registry::plugin_dir(&pending.manifest.id);
    fs::create_dir_all(&plugin_dir).map_err(|e| ServiceError::Io(e.to_string()))?;
    // 入口统一写成 plugin.wasm，运行期按固定名读取；清单的 entry.wasm 在解包时已生效。
    // assets/ 等附带文件按解包清单原样落进私有目录。
    fs::write(plugin_dir.join("plugin.wasm"), &pending.wasm_bytes)
        .map_err(|e| ServiceError::Io(e.to_string()))?;
    for relative in &pending.files {
        if relative == &pending.entry_relative || relative == Path::new("manifest.json") {
            continue;
        }
        let source = pending.temp_dir.join(relative);
        let target = plugin_dir.join(relative);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| ServiceError::Io(e.to_string()))?;
        }
        if source.is_file() {
            fs::copy(&source, &target).map_err(|e| ServiceError::Io(e.to_string()))?;
        }
    }
    let manifest_json = serde_json::to_string_pretty(&pending.manifest)
        .map_err(|e| ServiceError::Io(e.to_string()))?;
    fs::write(plugin_dir.join("manifest.json"), manifest_json)
        .map_err(|e| ServiceError::Io(e.to_string()))?;

    let mut registry = registry::load();
    let installed = InstalledPlugin {
        id: pending.manifest.id.clone(),
        name: pending.manifest.name.clone(),
        version: pending.manifest.version.clone(),
        granted_permissions: granted.clone(),
        enabled: true,
    };
    registry.installed.push(installed.clone());
    registry.grants.push(Grant {
        plugin_id: pending.manifest.id.clone(),
        permissions: granted.clone(),
    });
    registry::save(&registry).map_err(ServiceError::Io)?;
    crate::plugins::subscription::refresh();

    let result = runtime::call_export(&pending.manifest.id, "on_load", "{}");
    let _ = fs::remove_dir_all(&pending.temp_dir);
    match result {
        Ok(_) => {
            crate::bus::publish(crate::bus::event::Event::host(
                crate::bus::event::PLUGIN_INSTALLED,
                &serde_json::json!({ "id": pending.manifest.id, "version": pending.manifest.version }),
            ));
            Ok(installed)
        }
        Err(error) => {
            crate::logging::error(
                "plugins",
                &format!("on_load 失败: {error:?}，插件已安装但标记为失败"),
            );
            crate::bus::publish(crate::bus::event::Event::host(
                crate::bus::event::PLUGIN_FAILED,
                &serde_json::json!({
                    "id": pending.manifest.id,
                    "code": "PLUGIN_WASM_FAILED",
                    "detail": format!("on_load 失败: {error:?}"),
                }),
            ));
            Err(ServiceError::Runtime(error))
        }
    }
}

fn take_pending() -> Result<PendingInstall, ServiceError> {
    PENDING
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
        .ok_or(ServiceError::NoPending)
}

/// 读暂存里的缺失依赖清单，不动暂存记录；没有暂存时 `PLUGIN_MANIFEST_INVALID`。
fn pending_missing_required() -> Result<Vec<String>, ServiceError> {
    PENDING
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .map(|pending| pending.missing_required.clone())
        .ok_or(ServiceError::NoPending)
}

/// 已安装插件列表。
pub fn list() -> Vec<InstalledPlugin> {
    registry::load().installed
}

/// 保存启停状态并同步订阅；不改授权与文件，也不重跑安装回调。
pub fn set_enabled(plugin_id: &str, enabled: bool) -> Result<InstalledPlugin, ServiceError> {
    let mut registry = registry::load();
    let mut matches = registry
        .installed
        .iter_mut()
        .filter(|item| item.id == plugin_id);
    let plugin = matches.next().ok_or(ServiceError::NotFound)?;
    let mut changed = plugin.enabled != enabled;
    plugin.enabled = enabled;
    let updated = plugin.clone();
    // 旧注册表可能有相同 id 的多条记录；它们共用同一个目录和订阅标识。
    for plugin in matches {
        changed |= plugin.enabled != enabled;
        plugin.enabled = enabled;
    }
    if changed {
        registry::save(&registry).map_err(ServiceError::Io)?;
        crate::plugins::subscription::refresh();
    }
    Ok(updated)
}

/// 卸载插件：删除私有目录与授权表记录，发布 `plugin.uninstalled`。
pub fn uninstall(plugin_id: &str) -> Result<(), ServiceError> {
    let mut registry = registry::load();
    let index = registry
        .installed
        .iter()
        .position(|item| item.id == plugin_id)
        .ok_or(ServiceError::NotFound)?;
    registry.installed.remove(index);
    registry.grants.retain(|grant| grant.plugin_id != plugin_id);
    registry::save(&registry).map_err(ServiceError::Io)?;
    crate::plugins::subscription::refresh();
    let _ = fs::remove_dir_all(registry::plugin_dir(plugin_id));
    crate::bus::publish(crate::bus::event::Event::host(
        crate::bus::event::PLUGIN_UNINSTALLED,
        &serde_json::json!({ "id": plugin_id }),
    ));
    Ok(())
}

/// 调用已安装插件的导出函数；参数 JSON 原样传入。
pub fn invoke(
    plugin_id: &str,
    export: &str,
    args_json: &str,
) -> Result<runtime::CallResult, ServiceError> {
    let registry = registry::load();
    let plugin = registry
        .installed
        .iter()
        .find(|item| item.id == plugin_id)
        .ok_or(ServiceError::NotFound)?;
    if !plugin.enabled {
        return Err(ServiceError::Disabled);
    }
    let result = runtime::call_export(plugin_id, export, args_json)?;
    Ok(result)
}

/// 把服务错误转成带稳定码前缀的错误串，供 command 层返回。
pub fn error_string(error: &ServiceError) -> String {
    format!("{}: {error:?}", error.code())
}

/// 进程内串行闸门：测试并行运行时共享 `PENDING` 与 `plugins.json`，
/// 三个编排单测都先取这把锁，避免相互清空暂存或读到另一个用例的注册表。
#[cfg(test)]
static TEST_LOCK: Mutex<()> = Mutex::new(());

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugins::package::write_test_package;

    /// 清掉测试用的注册表记录与私有目录：上一次用例崩溃留下的记录会让
    /// `prepare` 直接返回 `AlreadyInstalled`，测试不应依赖真实数据目录的状态。
    fn clean_installed_sample() {
        let mut registry = registry::load();
        registry
            .installed
            .retain(|item| item.id != "com.example.sample");
        registry
            .grants
            .retain(|grant| grant.plugin_id != "com.example.sample");
        let _ = registry::save(&registry);
        let _ = fs::remove_dir_all(registry::plugin_dir("com.example.sample"));
        *PENDING.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("msl-service-test-{name}"));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn valid_manifest_json() -> String {
        serde_json::json!({
            "id": "com.example.sample",
            "name": "示例插件",
            "version": "1.0.0",
            "minLauncherVersion": "0.0.0",
            "entry": { "wasm": "plugin.wasm" },
            "permissions": ["network:fetch"],
            "dependencies": []
        })
        .to_string()
    }

    fn minimal_wasm() -> Vec<u8> {
        crate::plugins::runtime::wat_to_wasm(
            r#"(module
                (memory (export "memory") 1)
                (func (export "on_load") (param i32 i32) (result i32) i32.const 0)
            )"#,
        )
    }

    #[test]
    fn prepare_then_reject_leaves_no_pending() {
        let _guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        clean_installed_sample();
        let dir = temp_dir("reject");
        let package = dir.join("sample.mslplugin");
        write_test_package(&package, &valid_manifest_json(), &minimal_wasm()).unwrap();
        let preview = prepare(&package).unwrap();
        assert_eq!(preview.id, "com.example.sample");
        assert_eq!(preview.permissions, vec!["network:fetch"]);
        assert_eq!(reject(), Err(ServiceError::UserRejected));
        assert!(PENDING.lock().unwrap().is_none());
    }

    #[test]
    fn confirm_without_pending_is_rejected() {
        let _guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        *PENDING.lock().unwrap() = None;
        assert!(matches!(confirm(vec![]), Err(ServiceError::NoPending)));
    }

    #[test]
    fn error_codes_are_stable() {
        assert_eq!(
            ServiceError::AlreadyInstalled.code(),
            "PLUGIN_ALREADY_INSTALLED"
        );
        assert_eq!(ServiceError::UserRejected.code(), "PLUGIN_USER_REJECTED");
        assert_eq!(ServiceError::NotFound.code(), "PLUGIN_NOT_FOUND");
        assert_eq!(ServiceError::Disabled.code(), "PLUGIN_DISABLED");
        assert_eq!(
            ServiceError::MissingRequired(vec![]).code(),
            "PLUGIN_DEPENDENCY_MISSING"
        );
    }

    /// 缺必选依赖时预览仍返回给对话框，确认安装被 `PLUGIN_DEPENDENCY_MISSING` 阻断。
    #[test]
    fn missing_required_blocks_confirm_after_preview() {
        let _guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        clean_installed_sample();
        let dir = temp_dir("missing-dep");
        let package = dir.join("sample.mslplugin");
        let manifest = serde_json::json!({
            "id": "com.example.sample",
            "name": "示例插件",
            "version": "1.0.0",
            "minLauncherVersion": "0.0.0",
            "entry": { "wasm": "plugin.wasm" },
            "dependencies": [
                { "id": "com.example.absent", "version": "^1.0.0", "optional": false }
            ]
        })
        .to_string();
        write_test_package(&package, &manifest, &minimal_wasm()).unwrap();
        let preview = prepare(&package).expect("预览应返回");
        assert_eq!(preview.missing_required, vec!["com.example.absent"]);
        assert!(matches!(
            confirm(vec![]),
            Err(ServiceError::MissingRequired(_))
        ));
        assert_eq!(reject(), Err(ServiceError::UserRejected));
    }

    /// 夹具端到端：安装真实 `.mslplugin`，验证启停、订阅、调用与卸载。
    /// 注册表写到真实数据目录，测试结束前卸载并清除记录。
    #[test]
    fn fixture_package_respects_enabled_state() {
        let _guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        clean_installed_sample();
        let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests")
            .join("fixtures")
            .join("sample.mslplugin");
        let preview = prepare(&fixture).expect("夹具应通过校验");
        assert_eq!(preview.id, "com.example.sample");
        assert!(preview.permissions.contains(&"network:fetch".to_string()));
        assert_eq!(preview.skipped_optional, vec!["com.example.core"]);

        let grants = vec!["network:fetch".to_string(), "bus:subscribe".to_string()];
        let installed = confirm(grants.clone()).expect("夹具应安装成功");
        assert_eq!(installed.id, "com.example.sample");
        assert!(installed.enabled);
        assert_eq!(
            list()
                .iter()
                .filter(|p| p.id == "com.example.sample")
                .count(),
            1
        );
        let plugin_id = "com.example.sample";
        let subscribed = || {
            let (subscribers, _) = crate::bus::bus()
                .lock()
                .unwrap()
                .dispatch_plan(crate::bus::event::APPS_CHANGED);
            let id = crate::plugins::subscription::subscription_id(plugin_id);
            subscribers
                .iter()
                .any(|subscriber| subscriber.id() == id.as_str())
        };
        assert!(subscribed());
        assert_eq!(
            invoke(plugin_id, "on_command", "{}").unwrap().return_code,
            0
        );

        let disabled = set_enabled(plugin_id, false).unwrap();
        assert!(!disabled.enabled);
        assert_eq!(disabled.granted_permissions, grants);
        assert!(registry::plugin_dir(plugin_id)
            .join("plugin.wasm")
            .is_file());
        crate::plugins::subscription::refresh();
        let stored = list().into_iter().find(|p| p.id == plugin_id).unwrap();
        assert!(!stored.enabled);
        assert!(!subscribed());
        assert!(matches!(
            invoke(plugin_id, "on_command", "{}"),
            Err(ServiceError::Disabled)
        ));

        let enabled = set_enabled(plugin_id, true).unwrap();
        assert!(enabled.enabled);
        assert_eq!(enabled.granted_permissions, grants);
        assert!(subscribed());
        assert_eq!(
            invoke(plugin_id, "on_command", "{}").unwrap().return_code,
            0
        );
        assert_eq!(uninstall(plugin_id), Ok(()));
        assert!(matches!(
            set_enabled(plugin_id, true),
            Err(ServiceError::NotFound)
        ));
    }
}
