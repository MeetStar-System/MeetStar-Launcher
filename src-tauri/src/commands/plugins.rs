//! 插件系统命令：两段式安装、启停、列表、卸载、调用与「外部双击打开」的路径交接。
//!
//! `plugin_install_prepare` 只返回预览，用户同意后 `plugin_install_confirm` 才落盘；
//! 拒绝走 `plugin_install_reject`，授权表保持原样。
//!
//! `plugin_take_pending_path` / `plugin_take_complete` 是双击 `.mslplugin` 的交接对：
//! 取走全部待处理路径但不清空，前端逐条处理完再回执。清空太早会在界面还没就绪时
//! 丢路径，只推事件不清理会重复安装同一个包（详见 `second_instance`）。

use crate::plugins::service::{self, ServiceError};
use crate::plugins::InstallPreview;
use crate::plugins::InstalledPlugin;

use serde::Serialize;

/// 调用一个插件导出函数的结果形状。
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInvokeResult {
    pub return_code: i32,
    pub host_result: serde_json::Value,
}

fn map_error(error: ServiceError) -> String {
    service::error_string(&error)
}

/// 选择并校验 `.mslplugin`，返回安装预览。
#[tauri::command]
pub fn plugin_install_prepare(package_path: String) -> Result<InstallPreview, String> {
    service::prepare(std::path::Path::new(&package_path)).map_err(map_error)
}

/// 用户同意安装；`grantedPermissions` 是安装对话框勾选的权限项。
#[tauri::command]
pub fn plugin_install_confirm(granted_permissions: Vec<String>) -> Result<InstalledPlugin, String> {
    service::confirm(granted_permissions).map_err(map_error)
}

/// 用户拒绝安装；清理暂存并返回 `PLUGIN_USER_REJECTED`。
#[tauri::command]
pub fn plugin_install_reject() -> Result<(), String> {
    service::reject().map_err(map_error)
}

/// 已安装插件列表。
#[tauri::command]
pub fn plugin_list() -> Vec<InstalledPlugin> {
    service::list()
}

/// 启用或停用插件；成功后返回已保存的状态。
#[tauri::command]
pub fn plugin_set_enabled(plugin_id: String, enabled: bool) -> Result<InstalledPlugin, String> {
    service::set_enabled(&plugin_id, enabled).map_err(map_error)
}

/// 卸载插件。
#[tauri::command]
pub fn plugin_uninstall(plugin_id: String) -> Result<(), String> {
    service::uninstall(&plugin_id).map_err(map_error)
}

/// 调用插件导出函数。
#[tauri::command]
pub fn plugin_invoke(
    plugin_id: String,
    export: String,
    args_json: Option<String>,
) -> Result<PluginInvokeResult, String> {
    let result = service::invoke(&plugin_id, &export, args_json.as_deref().unwrap_or("{}"))
        .map_err(map_error)?;
    Ok(PluginInvokeResult {
        return_code: result.return_code,
        host_result: result.host_result,
    })
}

/// 取系统文件关联带来的待安装路径快照；队列不清空，前端逐条回执后才移除。
#[tauri::command]
pub fn plugin_take_pending_path(app: tauri::AppHandle) -> Vec<String> {
    crate::second_instance::take_pending(&app)
}

/// 回执一条已处理的插件包路径；队列里没有该路径时返回 false。
#[tauri::command]
pub fn plugin_take_complete(app: tauri::AppHandle, path: String) -> bool {
    crate::second_instance::complete_pending(&app, &path)
}
