//! 模块可用性命令。
//!
//! 账户服务须同时编入应用并具备协议配置。前端按返回的模块标识启用入口。

#[tauri::command]
pub fn modules_list() -> Vec<String> {
    let mut modules: Vec<String> = Vec::new();
    if crate::domain::account::is_available() {
        modules.push("accounts".to_string());
    }
    #[cfg(feature = "downloader")]
    {
        modules.push("downloader".to_string());
    }
    modules
}
