//! 原生文件与目录选择命令，走 `domain/dialogs.rs` 的 tauri-plugin-dialog 封装。
//!
//! 对话框是宿主窗口模态，命令必须是 async；用户取消时返回 None。

#[tauri::command]
pub async fn dialog_pick_executable(app: tauri::AppHandle) -> Option<String> {
    crate::domain::dialogs::pick_executable(&app).await
}

#[tauri::command]
pub async fn dialog_pick_folder(app: tauri::AppHandle) -> Option<String> {
    crate::domain::dialogs::pick_folder(&app).await
}

#[tauri::command]
pub async fn dialog_pick_image(app: tauri::AppHandle) -> Option<String> {
    crate::domain::dialogs::pick_image(&app).await
}

#[tauri::command]
pub async fn dialog_pick_wallpaper(app: tauri::AppHandle) -> Option<String> {
    crate::domain::dialogs::pick_wallpaper(&app).await
}

#[tauri::command]
pub async fn dialog_pick_plugin(app: tauri::AppHandle) -> Option<String> {
    crate::domain::dialogs::pick_plugin(&app).await
}
