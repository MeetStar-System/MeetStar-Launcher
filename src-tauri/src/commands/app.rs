//! 应用列表与启动命令。
//!
//! 业务失败返回稳定码前缀：`APP_NOT_FOUND:` / `APP_ALREADY_RUNNING:` / `EXECUTABLE_NOT_FOUND:`；
//! 外观写入经 `commands/appearance.rs`，库状态变更经 `bus/` 发布。

use crate::commands::{with_library, LibState};
use crate::domain::instances;
use crate::domain::launch_tasks::{self, Stage};
use crate::domain::{config, launcher, library, saves};
use crate::models::LauncherApp;

/// 按分组返回条目，空分组返回空列表。
#[tauri::command]
pub(crate) fn list_instances(
    state: LibState<'_>,
    game_id: String,
) -> Result<Vec<library::GameItem>, String> {
    config::ensure_ready()?;
    with_library(&state, |lib| {
        Ok(lib
            .items
            .iter()
            .filter(|i| i.instance.game_id == game_id)
            .cloned()
            .collect())
    })
}
/// 保存前核对分组、路径与运行状态。
#[tauri::command]
pub(crate) fn save_instance(
    state: LibState<'_>,
    instance: LauncherApp,
) -> Result<library::GameItem, String> {
    with_library(&state, |lib| instances::save(lib, instance))
}
/// 移除登记，文件和存档保留。
#[tauri::command]
pub(crate) fn remove_instance(state: LibState<'_>, instance_id: String) -> Result<bool, String> {
    with_library(&state, |lib| {
        let name = instances::resolve(lib, "", Some(&instance_id))?
            .name
            .clone();
        library::remove(lib, &name)
    })
}
/// 持久化选中实例，落盘失败保留原值。
#[tauri::command]
pub(crate) fn select_instance(state: LibState<'_>, instance_id: String) -> Result<String, String> {
    with_library(&state, |lib| {
        let name = instances::resolve(lib, "", Some(&instance_id))?
            .name
            .clone();
        let mut next = lib.appearance.clone();
        next.selected_game = name.clone();
        config::save_appearance(&next).map_err(|e| format!("CONFIG_IO: {e}"))?;
        lib.appearance = next;
        crate::bus::publish(crate::bus::event::Event::host(
            crate::bus::event::APPEARANCE_CHANGED,
            &lib.appearance,
        ));
        Ok(name)
    })
}
use tauri::{AppHandle, Manager};

/// 整表拉取。封面以约定路径随行，前端经 asset 协议按路径取图。
#[tauri::command]
pub fn list_apps(state: LibState<'_>) -> Result<Vec<library::GameItem>, String> {
    config::ensure_ready()?;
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
                && memory::enabled(
                    &lib.appearance.memory_optimization,
                    &instances::resolve(lib, &name, None)?.instance.instance_id,
                ))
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
    mut app: LauncherApp,
    original_name: Option<String>,
) -> Result<library::GameItem, String> {
    with_library(&state, |lib| {
        app.instance = Default::default();
        if let Some(old) = lib
            .items
            .iter()
            .find(|i| i.name == original_name.as_deref().unwrap_or(&app.name))
        {
            instances::writable(&old.executable_path)?
        }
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
    tauri::async_runtime::spawn_blocking(move || check_health(&app, &name, modpack.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

fn check_health(
    app: &AppHandle,
    name: &str,
    modpack: Option<&str>,
) -> Result<crate::domain::mods::preflight::LaunchHealth, String> {
    use crate::domain::mods::{self, preflight};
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
        .and_then(|dir| {
            preflight::launch_health(
                kind,
                &dir,
                library::version_label_for(&executable).as_deref(),
            )
        })
        .unwrap_or_else(preflight::LaunchHealth::unreadable))
}

/// 返回任务全量快照，供首次订阅与窗口恢复校准。
#[tauri::command]
pub(crate) fn launch_tasks() -> launch_tasks::Snapshot {
    launch_tasks::snapshot()
}

/// 提交当前确认版本，过期或重复请求返回 false。
#[tauri::command]
pub(crate) fn launch_task_decide(id: u64, proceed: bool, revision: u64) -> bool {
    launch_tasks::decide(id, proceed, revision)
}

/// 写入前可撤销，已经创建的进程不受影响。
#[tauri::command]
pub(crate) fn launch_task_cancel(id: u64) -> bool {
    launch_tasks::cancel(id)
}

/// 排队等待启动结果。取消返回 false，业务错误沿用原启动命令。
#[tauri::command]
pub(crate) async fn launch_task_start(
    app: AppHandle,
    instance_id: Option<String>,
    name: String,
    modpack: Option<String>,
    developer_mode: Option<bool>,
    resume: Option<saves::ResumeRequest>,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state: LibState<'_> = app.state();
        let item = with_library(&state, |lib| {
            instances::resolve(lib, &name, instance_id.as_deref()).cloned()
        })?;
        let name = item.name;
        let modpack = if resume.is_none() {
            modpack.or(item.instance.preferred_pack)
        } else {
            modpack
        };
        let path = launcher::process_path(std::path::Path::new(&item.executable_path));
        let Some(id) = launch_tasks::acquire(name.clone(), path)? else {
            return Ok(false);
        };
        let result: Result<bool, String> = (|| {
            let mut approved = None;
            let mut optimized = false;
            loop {
                let health = check_health(&app, &name, modpack.as_deref())?;
                if (health.unchecked || health.incompatible > 0 || !health.unavailable.is_empty())
                    && approved.as_ref() != Some(&health)
                {
                    if !launch_tasks::confirm(id, &health) {
                        return Ok(false);
                    }
                    approved = Some(health);
                    continue;
                }
                if !optimized
                    && cfg!(windows)
                    && with_library(&state, |lib| {
                        Ok(crate::domain::memory::enabled(
                            &lib.appearance.memory_optimization,
                            &item.instance.instance_id,
                        ))
                    })?
                {
                    if !launch_tasks::advance(id, Stage::Optimizing) {
                        return Ok(false);
                    }
                    if !launch_tasks::optimized(id, crate::domain::memory::run()) {
                        return Ok(false);
                    }
                    optimized = true;
                    continue;
                }
                break;
            }
            if !launch_tasks::advance(
                id,
                if modpack.is_some() {
                    Stage::ApplyingMods
                } else {
                    Stage::Starting
                },
            ) {
                return Ok(false);
            }
            launch_app_inner(
                &app,
                name,
                modpack,
                developer_mode.unwrap_or_default(),
                resume,
                Some(id),
            )?;
            Ok(true)
        })();
        if let Err(error) = &result {
            launch_tasks::fail(id, error)
        }
        result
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
            None,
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
    task: Option<u64>,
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
        if task.is_some_and(|id| {
            !launch_tasks::matches_path(
                id,
                &launcher::process_path(std::path::Path::new(&item.executable_path)),
            )
        }) {
            return Err("APP_NOT_FOUND: 游戏路径已更改".into());
        }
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
            crate::domain::mods::launch(lib, &name, &pack, &documents_dir, developer_mode, task)
        } else {
            let debug = crate::domain::mods::game_kind(&item.executable_path).and_then(|kind| {
                crate::domain::mods::collection_settings::active_debug(
                    kind,
                    &app.path().document_dir().ok()?,
                )
            });
            library::launch(lib, &name, developer_mode, resume.is_some(), debug, task)
                .map_err(|e| format!("EXECUTABLE_NOT_FOUND: {e}"))
        }
    })?;

    // 启动成功后记住选中的游戏，重启后回到同一次
    with_library(&state, |lib| {
        lib.appearance.selected_game = name;
        config::save_appearance(&lib.appearance)
    })
    .unwrap_or_else(|e| crate::logging::warn("launcher", &format!("记录已启动游戏失败: {e}")));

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
    instance_id: Option<String>,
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
            let name = instances::resolve(lib, &name, instance_id.as_deref())?
                .name
                .clone();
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
    app: AppHandle,
    name: String,
) -> Result<Vec<crate::domain::sessions::Record>, String> {
    let state: LibState<'_> = app.state();
    let id = with_library(&state, |lib| {
        Ok(instances::resolve(lib, &name, None)?
            .instance
            .instance_id
            .clone())
    })?;
    tauri::async_runtime::spawn_blocking(move || crate::domain::sessions::list(&name, &id))
        .await
        .map_err(|e| e.to_string())?
}
