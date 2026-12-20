//! 应用列表与启动命令。
//!
//! 业务失败返回稳定码前缀：`APP_NOT_FOUND:` / `EXECUTABLE_NOT_FOUND:`；
//! 外观写入经 `commands/appearance.rs`，库状态变更经 `bus/` 发布。

use crate::commands::{with_library, LibState};
use crate::domain::{config, library};
use crate::models::LauncherApp;
use tauri::{AppHandle, Manager};

/// 整表拉取。封面以约定路径随行，前端经 asset 协议按路径取图。
#[tauri::command]
pub fn list_apps(state: LibState<'_>) -> Result<Vec<library::GameItem>, String> {
    with_library(&state, |lib| Ok(lib.items.clone()))
}

/// 保存一个条目；`original_name` 非空表示编辑（可能是改名）。
#[tauri::command]
pub fn save_app(
    state: LibState<'_>,
    app: LauncherApp,
    original_name: Option<String>,
) -> Result<library::GameItem, String> {
    with_library(&state, |lib| {
        library::save(lib, app, original_name.as_deref())
    })
}

/// 移除条目。
#[tauri::command]
pub fn remove_app(state: LibState<'_>, name: String) -> Result<bool, String> {
    with_library(&state, |lib| library::remove(lib, &name))
}

/// 扫描本机已装的 Paradox 游戏；返回新入库的条目。
#[tauri::command]
pub fn scan_games(state: LibState<'_>) -> Result<Vec<library::GameItem>, String> {
    with_library(&state, |lib| library::scan(lib))
}

/// 启动游戏。错误串带稳定码前缀：`APP_NOT_FOUND:` / `EXECUTABLE_NOT_FOUND:`。
#[tauri::command]
pub async fn launch_app(
    app: AppHandle,
    name: String,
    modpack: Option<String>,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || launch_app_inner(&app, name, modpack))
        .await
        .map_err(|e| format!("EXECUTABLE_NOT_FOUND: {e}"))?
}

fn launch_app_inner(
    app: &AppHandle,
    name: String,
    modpack: Option<String>,
) -> Result<serde_json::Value, String> {
    let state: LibState<'_> = app.state();
    let exists = with_library(&state, |lib| {
        Ok(lib.items.iter().any(|item| item.name == name))
    })?;
    if !exists {
        return Err(format!("APP_NOT_FOUND: 找不到应用「{name}」。"));
    }

    let outcome = if let Some(pack) = modpack {
        let documents_dir = app
            .path()
            .document_dir()
            .map_err(|e| format!("MOD_IO: {e}"))?;
        with_library(&state, |lib| {
            crate::domain::mods::launch(lib, &name, &pack, &documents_dir)
        })?
    } else {
        with_library(&state, |lib| library::launch(lib, &name))
            .map_err(|e| format!("EXECUTABLE_NOT_FOUND: {e}"))?
    };

    // 启动成功后记住选中的游戏，重启后回到同一次
    with_library(&state, |lib| {
        lib.appearance.selected_game = name;
        config::save_appearance(&lib.appearance)
    })?;

    serde_json::to_value(outcome).map_err(|e| e.to_string())
}

/// 读取游戏安装目录声明的版本串；没有 launcher-settings.json 时返回 None。
#[tauri::command]
pub fn app_version(executable_path: String) -> Result<Option<String>, String> {
    // 版本读取在 domain/library.rs 内部实现；这里直接复用扫描同款逻辑
    Ok(library::version_label_for(&executable_path))
}
