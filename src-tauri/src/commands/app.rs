//! 应用列表与启动命令。
//!
//! 业务失败返回稳定码前缀：`APP_NOT_FOUND:` / `APP_ALREADY_RUNNING:` / `EXECUTABLE_NOT_FOUND:`；
//! 外观写入经 `commands/appearance.rs`，库状态变更经 `bus/` 发布。

use crate::commands::{with_library, LibState};
use crate::domain::{config, launcher, library, saves};
use crate::models::LauncherApp;
use tauri::{AppHandle, Manager};

/// 整表拉取。封面以约定路径随行，前端经 asset 协议按路径取图。
#[tauri::command]
pub fn list_apps(state: LibState<'_>) -> Result<Vec<library::GameItem>, String> {
    with_library(&state, |lib| Ok(lib.items.clone()))
}

/// 按当前库路径匹配运行中的条目。查询失败时前端保留上次快照。
#[tauri::command]
pub async fn running_apps(app: AppHandle) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state: LibState<'_> = app.state();
        let items = list_apps(state)?;
        Ok(launcher::running_apps(&items))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 手动操作省略游戏。自动操作关闭时返回空，等待授权期间释放库锁。
#[tauri::command]
pub(crate) async fn optimize_memory(
    app: AppHandle,
    game: Option<String>,
) -> Result<Option<crate::domain::memory::Report>, String> {
    use crate::domain::memory;
    if let Some(name) = game {
        let state: LibState<'_> = app.state();
        if !with_library(&state, |lib| {
            Ok(cfg!(windows)
                && lib.items.iter().any(|item| item.name == name)
                && memory::enabled(&lib.appearance.memory_optimization, &name))
        })? {
            return Ok(None);
        }
    }
    tauri::async_runtime::spawn_blocking(memory::run)
        .await
        .map(Some)
        .map_err(|error| error.to_string())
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
    with_library(&state, library::scan)
}

/// 只读检查，进程和程序路径错误阻止启动，配置读取失败交由界面确认。
#[tauri::command]
pub(crate) async fn launch_health(
    app: AppHandle,
    name: String,
    modpack: Option<String>,
) -> Result<crate::domain::mods::preflight::LaunchHealth, String> {
    use crate::domain::mods::{self, preflight};
    tauri::async_runtime::spawn_blocking(move || {
        let state: LibState<'_> = app.state();
        let executable = with_library(&state, |lib| {
            mods::game_config::ensure_writable(lib)?;
            lib.items
                .iter()
                .find(|item| item.name == name)
                .map(|item| item.executable_path.clone())
                .ok_or_else(|| format!("APP_NOT_FOUND: {name}"))
        })?;
        let path = std::path::Path::new(&executable);
        launcher::ensure_stopped(path)?;
        if !path.is_absolute() || !path.is_file() {
            return Err(format!("EXECUTABLE_NOT_FOUND: {executable}"));
        }
        let Some(kind) = mods::game_kind(&executable).filter(|_| modpack.is_none()) else {
            return Ok(preflight::LaunchHealth::default());
        };
        Ok(app
            .path()
            .document_dir()
            .map_err(|e| e.to_string())
            .and_then(|dir| preflight::launch_health(kind, &dir))
            .unwrap_or_else(preflight::LaunchHealth::unreadable))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 启动游戏。错误串带稳定码前缀：`APP_NOT_FOUND:` / `APP_ALREADY_RUNNING:` / `EXECUTABLE_NOT_FOUND:`。
#[tauri::command]
pub(crate) async fn launch_app(
    app: AppHandle,
    name: String,
    modpack: Option<String>,
    developer_mode: Option<bool>,
    resume: Option<saves::ResumeRequest>,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        launch_app_inner(
            &app,
            name,
            modpack,
            developer_mode.unwrap_or_default(),
            resume,
        )
    })
    .await
    .map_err(|e| format!("EXECUTABLE_NOT_FOUND: {e}"))?
}

fn launch_app_inner(
    app: &AppHandle,
    name: String,
    modpack: Option<String>,
    developer_mode: bool,
    resume: Option<saves::ResumeRequest>,
) -> Result<serde_json::Value, String> {
    let state: LibState<'_> = app.state();
    let documents_dir = (modpack.is_some() || resume.is_some())
        .then(|| {
            app.path()
                .document_dir()
                .map_err(|e| format!("MOD_IO: {e}"))
        })
        .transpose()?;
    let outcome = with_library(&state, |lib| {
        let item = lib
            .items
            .iter()
            .find(|item| item.name == name)
            .ok_or_else(|| format!("APP_NOT_FOUND: 找不到应用「{name}」。"))?;
        crate::domain::mods::game_config::ensure_writable(lib)?;
        launcher::ensure_stopped(std::path::Path::new(&item.executable_path))?;
        if let Some(expected) = &resume {
            let documents_dir = documents_dir
                .as_deref()
                .ok_or("SAVE_CHANGED: 存档目录不可用")?;
            let current = saves::resume_target(
                &item.executable_path,
                item.arguments.as_deref(),
                documents_dir,
            );
            if modpack.is_some()
                || !current.is_some_and(|target| {
                    target.name == expected.name && target.revision == expected.revision
                })
            {
                return Err("SAVE_CHANGED: 继续目标已变化".into());
            }
            super::saves::ensure_stopped(&item.executable_path)?;
        }
        if let Some((pack, documents_dir)) = modpack.zip(documents_dir) {
            crate::domain::mods::launch(lib, &name, &pack, &documents_dir, developer_mode)
        } else {
            let debug = crate::domain::mods::game_kind(&item.executable_path).and_then(|kind| {
                crate::domain::mods::collection_settings::active_debug(
                    kind,
                    &app.path().document_dir().ok()?,
                )
            });
            library::launch(lib, &name, developer_mode, resume.is_some(), debug)
                .map_err(|e| format!("EXECUTABLE_NOT_FOUND: {e}"))
        }
    })?;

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

/// 读取当前来源的游戏设置，共用模式下允许保存。库锁保证本启动器不会同时启动游戏和改写配置。
#[tauri::command]
pub async fn game_preferences(
    app: AppHandle,
    name: String,
    edit: Option<crate::domain::preferences::Edit>,
) -> Result<Option<crate::domain::preferences::Preferences>, String> {
    let documents = app
        .path()
        .document_dir()
        .map_err(|e| format!("GAME_SETTINGS_IO: {e}"))?;
    let monitors = app
        .available_monitors()
        .map_err(|e| format!("GAME_SETTINGS_IO: {e}"))?
        .iter()
        .enumerate()
        .map(|(i, m)| format!("{} · {} × {}", i + 1, m.size().width, m.size().height))
        .collect::<Vec<_>>();
    tauri::async_runtime::spawn_blocking(move || {
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| {
            library::game_preferences(lib, &name, &documents, &monitors, edit)
        })
    })
    .await
    .map_err(|e| format!("GAME_SETTINGS_IO: {e}"))?
}

/// 读取当前运行快照。后台线程启动失败时返回错误，下一次读取可重试。
#[tauri::command]
pub(crate) fn runtime_snapshot(
    app: AppHandle,
    _library: LibState<'_>,
) -> Result<crate::domain::runtime::Snapshot, String> {
    crate::domain::runtime::snapshot(app)
}

/// 保留单次进程查询接口。枚举失败时由调用方决定重试时机。
#[tauri::command]
pub(crate) async fn steam_running() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(crate::domain::runtime::steam_running)
        .await
        .map_err(|e| e.to_string())?
}

/// 只按条目名称筛选本机记录，损坏时返回错误供页面重试。
#[tauri::command]
pub(crate) async fn game_sessions(
    name: String,
) -> Result<Vec<crate::domain::sessions::Record>, String> {
    tauri::async_runtime::spawn_blocking(move || crate::domain::sessions::list(&name))
        .await
        .map_err(|e| e.to_string())?
}
