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
