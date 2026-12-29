//! 日志读取命令：供前端查看器读取 `logs/` 目录内的文件。
//!
//! 路径只允许 `logs/` 内文件名，越界返回 `LOG_READ_DENIED`；
//! 大文件截断尾部并返回 `truncated` 标志。
//! `log_list` 只列文件名、不带目录，与 `log_read` 的入参形状一致。

use serde::Serialize;

/// `log_read` 的返回形状。
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogContent {
    pub name: String,
    pub content: String,
    pub truncated: bool,
}

/// 列出可读日志文件：当前 `host.log` 在前，其后是轮转产物（新的在前）。
#[tauri::command]
pub fn log_list() -> Vec<String> {
    crate::logging::appender::list_log_files()
}

/// 读取一份日志文件内容；文件名为 `host.log` 或轮转产物名。
#[tauri::command]
pub fn log_read(name: String) -> Result<LogContent, String> {
    let (content, truncated) = crate::logging::appender::read_log_file(&name)?;
    Ok(LogContent {
        name,
        content,
        truncated,
    })
}

use crate::logging::{appender::log_dir, archive};
fn failure(e: impl std::fmt::Display) -> String {
    format!("LOG_MANAGEMENT_FAILED: {e}")
}
/// 目录读取失败时提示刷新。
#[tauri::command]
pub async fn log_inventory() -> Result<serde_json::Value, String> {
    archive::inventory().map_err(failure)
}
/// 归档身份变化或写入失败时刷新清单。
#[tauri::command]
pub async fn log_delete(ids: Vec<String>) -> Result<(), String> {
    archive::delete(&log_dir(), &ids).map_err(failure)
}
/// 启动系统文件管理器，失败交由设置页提示。
#[tauri::command]
pub async fn log_open_folder() -> Result<(), String> {
    std::process::Command::new(if cfg!(windows) { "explorer" } else { "open" })
        .arg(log_dir())
        .spawn()
        .map(|_| ())
        .map_err(failure)
}
/// 取消时返回 false，拒绝覆盖现有文件。
#[tauri::command]
pub async fn log_export(app: tauri::AppHandle, id: String) -> Result<bool, String> {
    let (name, file) = archive::source(&id).map_err(failure)?;
    let Some(path) = crate::domain::dialogs::save_log(&app, &name).await else {
        return Ok(false);
    };
    let path = std::path::Path::new(&path);
    let parent = path
        .parent()
        .filter(|d| d.is_absolute())
        .ok_or_else(|| failure("无效目录"))?;
    if parent.canonicalize().map_err(failure)? == log_dir().canonicalize().map_err(failure)? {
        return Err(failure("请选择其他目录"));
    }
    let mut tmp = tempfile::NamedTempFile::new_in(parent).map_err(failure)?;
    use std::io::Read;
    let size = file.metadata().map_err(failure)?.len();
    std::io::copy(&mut file.take(size), &mut tmp).map_err(failure)?;
    tmp.persist_noclobber(path).map_err(failure)?;
    Ok(true)
}
