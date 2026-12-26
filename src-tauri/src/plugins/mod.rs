//! WASM 插件系统：清单、容器、权限、依赖、注册表、运行时与宿主能力。
//!
//! 插件文件类型 `.mslplugin`（zip 容器），安装走「prepare → 用户同意 → confirm」两段式。
//! 权限按 `资源:动作` 命名，运行时宿主函数逐次校验授权表；
//! 依赖解析用 semver 区间与 DAG 拓扑序，失败返回稳定错误码。
//! 运行时在 `runtime.rs` 用 wasmtime 实例化，插件经 `bus/` 订阅领域事件。

pub mod dependency;
pub mod fs_access;
pub mod fs_path;
pub mod host_functions;
pub mod manifest;
pub mod package;
pub mod permission;
pub mod registry;
pub mod runtime;
pub mod service;
pub mod session;
pub mod subscription;

use serde::{Deserialize, Serialize};

/// 安装准备结果：对话框据此逐项列出权限与依赖，用户同意前不落盘。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallPreview {
    pub id: String,
    pub name: String,
    pub version: String,
    pub permissions: Vec<String>,
    pub dependencies: Vec<manifest::Dependency>,
    pub subscribes: Vec<String>,
    pub resolved_order: Vec<String>,
    pub missing_required: Vec<String>,
    pub skipped_optional: Vec<String>,
}

/// 已安装插件的对外形状。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPlugin {
    pub id: String,
    pub name: String,
    pub version: String,
    pub granted_permissions: Vec<String>,
    #[serde(default = "default_plugin_enabled")]
    pub enabled: bool,
}

fn default_plugin_enabled() -> bool {
    true
}
