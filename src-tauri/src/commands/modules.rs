//! 模块可用性命令。
//!
//! 各 feature 打开时对应子模块源码已编译进装配壳，返回其模块标识；
//! 关闭时返回剩余可用的模块表，前端据此按「模块不可用」降级。

#[tauri::command]
pub fn modules_list() -> Vec<String> {
    // 条件编译下 `modules.push` 只在 feature 打开时存在，用 allow 消除降级构建的
    // unused_mut 警告；两分支都关闭时返回空表，这是合法的「无可选模块」状态。
    #[allow(unused_mut)]
    let mut modules: Vec<String> = Vec::new();
    #[cfg(feature = "accounts")]
    {
        modules.push("accounts".to_string());
    }
    #[cfg(feature = "downloader")]
    {
        modules.push("downloader".to_string());
    }
    modules
}
