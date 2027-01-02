//! Mod 管理的 Tauri 命令。通过游戏库查找游戏并串行化整合包操作。

use tauri::{AppHandle, Manager};

use crate::commands::{with_library, LibState};
use crate::domain::dialogs;
use crate::domain::mods::{self, ModState, Modpack};
use std::path::Path;

/// 仅接受游戏名。后台线程解析监测目录，未适配或已经移除的条目不再监听。
#[tauri::command]
pub async fn mods_watch(app: AppHandle, games: Vec<String>) -> Result<(), String> {
    if games.is_empty() {
        mods::watch::clear();
        return Ok(());
    }
    let generation = mods::watch::begin();
    tauri::async_runtime::spawn_blocking(move || {
        let documents = app
            .path()
            .document_dir()
            .map_err(|e| format!("MOD_IO: {e}"))?;
        let state: LibState<'_> = app.state();
        let targets = with_library(&state, |lib| {
            Ok(mods::watch::targets(lib, &games, &documents))
        })?;
        mods::watch::replace(generation, targets)
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 注册外部平台任务或公开 ZIP 直链，传输由下载引擎负责。
#[tauri::command]
pub async fn mods_task_add(
    app: AppHandle,
    game: String,
    source: String,
    item_id: String,
    local_name: Option<String>,
    url: Option<String>,
) -> Result<impl serde::Serialize, String> {
    {
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| mods::require_game(lib, &game).map(|_| ()))?;
    }
    if source == "direct" && !downloader_bridge::is_available() {
        return Err("DOWNLOADER_UNAVAILABLE: 当前构建未包含下载器模块".into());
    }
    let url = if source == "direct" {
        Some(
            url.filter(|url| {
                url.len() <= 4096
                    && reqwest::Url::parse(url).is_ok_and(|url| {
                        matches!(url.scheme(), "http" | "https")
                            && url.host_str().is_some()
                            && url.username().is_empty()
                            && url.password().is_none()
                    })
            })
            .ok_or("MOD_INVALID: 下载链接无效")?,
        )
    } else {
        None
    };
    let task = mods::tasks::register(&game, &source, &item_id, local_name, url.clone())?;
    if let Some(url) = url {
        let path = mods::tasks::archive(&task.id)?;
        let data = crate::domain::config::default_directory()
            .to_string_lossy()
            .into_owned();
        let payload = serde_json::json!({ "url": url, "targetPath": path, "taskId": task.id, "overwrite": false });
        if let Err(error) = downloader_bridge::invoke("enqueue", &payload, &data).await {
            mods::tasks::mark(&task.id, None, Some(error.clone()))?;
            return Err(error);
        }
    }
    Ok(task)
}

/// 下载引擎未恢复任务时重新入队；已登记的暂停/失败任务由引擎继续。
#[tauri::command]
pub async fn mods_task_retry(id: String) -> Result<(), String> {
    let task = mods::tasks::get(&id)?;
    if task.source != "direct"
        || task.installed_id.is_some()
        || mods::tasks::archive(&id)?.is_file()
    {
        return Err("MOD_INVALID: 该任务无需重新下载".into());
    }
    let data = crate::domain::config::default_directory()
        .to_string_lossy()
        .into_owned();
    let request = serde_json::json!({"taskId": id});
    mods::tasks::mark(&id, None, None)?;
    let result = match downloader_bridge::invoke("status", &request, &data).await {
        Ok(_) => downloader_bridge::invoke("resume", &request, &data).await,
        Err(error) if error.starts_with("DOWNLOADER_TASK_NOT_FOUND:") => {
            let url = task.download_url.ok_or("MOD_INVALID: 下载链接已丢失")?;
            downloader_bridge::invoke("enqueue", &serde_json::json!({"taskId": id, "url": url, "targetPath": mods::tasks::archive(&id)?, "overwrite": false}), &data).await
        }
        Err(error) => Err(error),
    };
    match result {
        Ok(_) => Ok(()),
        Err(error) => {
            mods::tasks::mark(&id, None, Some(error.clone()))?;
            Err(error)
        }
    }
}

/// 监听下载器完成事件，只为宿主登记的 ZIP 执行安装。
pub(crate) fn attach_download_install(app: &AppHandle) {
    use tauri::Listener;
    let handle = app.clone();
    app.listen("downloader-completed", move |event| {
        let Ok(payload) = serde_json::from_str::<serde_json::Value>(event.payload()) else {
            return;
        };
        let Some(id) = payload.get("taskId").and_then(|value| value.as_str()) else {
            return;
        };
        let Ok(task) = mods::tasks::get(id) else {
            return;
        };
        if task.source != "direct" || task.installed_id.is_some() {
            return;
        }
        let handle = handle.clone();
        let id = id.to_owned();
        tauri::async_runtime::spawn(async move {
            if let Err(error) = mods_task_install(handle, id).await {
                log::warn!("下载模组安装失败：{error}");
            }
        });
    });
}

/// 返回已登记任务与平台安装状态。
#[tauri::command]
pub async fn mods_tasks(app: AppHandle) -> Result<impl serde::Serialize, String> {
    let documents = app
        .path()
        .document_dir()
        .map_err(|e| format!("MOD_IO: {e}"))?;
    tauri::async_runtime::spawn_blocking(move || mods::tasks::list(&documents))
        .await
        .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 通过 ZIP 导入守卫安装直链任务；失败保留暂存文件。
#[tauri::command]
pub async fn mods_task_install(app: AppHandle, id: String) -> Result<String, String> {
    let documents = app
        .path()
        .document_dir()
        .map_err(|e| format!("MOD_IO: {e}"))?;
    tauri::async_runtime::spawn_blocking(move || {
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| {
            let task = mods::tasks::get(&id)?;
            if let Some(installed) = task.installed_id {
                return Ok(installed);
            }
            if task.source != "direct" {
                return Err("MOD_INVALID: 该任务由平台负责安装".into());
            }
            let path = mods::tasks::archive(&id)?;
            if !path.is_file() {
                return Err("MOD_MISSING: 下载文件尚未完成".into());
            }
            match mods::import_mod(
                lib,
                &task.game,
                &documents,
                &path,
                task.local_name.as_deref(),
                None,
            ) {
                Ok(installed) => {
                    mods::tasks::mark(&id, Some(installed.clone()), None)?;
                    Ok(installed)
                }
                Err(error) => {
                    mods::tasks::mark(&id, None, Some(error.clone()))?;
                    Err(error)
                }
            }
        })
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 删除业务跟踪记录；下载器任务由下载器控制接口管理。
#[tauri::command]
pub fn mods_task_forget(state: LibState<'_>, id: String) -> Result<(), String> {
    with_library(&state, |_| mods::tasks::forget(&id))
}

/// 检查整合包草稿；文件读取在后台执行，失败返回 MOD_IO 或 MOD_INVALID。
// 参数列表即 IPC 载荷形状（每个参数对应前端 invoke 的一个键），收进结构体属于契约变更。
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn mods_analyze(
    app: AppHandle,
    event_request: Option<u64>,
    scan_request: Option<u64>,
    force: Option<bool>,
    webview: tauri::Webview,
    progress: Option<tauri::ipc::JavaScriptChannelId>,
    game: String,
    pack: Modpack,
) -> Result<impl serde::Serialize, String> {
    let documents = app
        .path()
        .document_dir()
        .map_err(|e| format!("MOD_IO: {e}"))?;
    {
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| mods::require_game(lib, &game).map(|_| ()))?;
    }
    if event_request.is_some() && scan_request.is_some() {
        return Err("MOD_INVALID: 分析标识重复".into());
    }
    let run = if let Some(id) = event_request.or(scan_request) {
        mods::begin(id)?;
        let progress = progress.map(|channel| channel.channel_on::<_, mods::Progress>(webview));
        Some(mods::Run::new(
            id,
            event_request.is_some(),
            force.unwrap_or(false),
            move |value| {
                if progress
                    .as_ref()
                    .is_some_and(|channel| channel.send(value).is_err())
                {
                    mods::cancel(id);
                }
            },
        ))
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || mods::analyze(&game, &documents, &pack, run))
        .await
        .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 取消指定分析，已结束或被替换的请求不影响当前扫描。
#[tauri::command]
pub fn mods_cancel_analysis(event_request: u64) {
    mods::cancel(event_request);
}

/// 检查已保存整合包的内容，修订变化时要求刷新后重试。
#[tauri::command]
pub async fn modpack_check(
    app: AppHandle,
    game: String,
    pack: Modpack,
) -> Result<impl serde::Serialize, String> {
    let documents = app
        .path()
        .document_dir()
        .map_err(|e| format!("MOD_IO: {e}"))?;
    {
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| mods::require_game(lib, &game).map(|_| ()))?;
    }
    tauri::async_runtime::spawn_blocking(move || mods::check(&game, &documents, &pack))
        .await
        .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 批量跟踪已确认的缺失项；预检与提交之间发生修改时要求重新检查。
#[tauri::command]
pub async fn modpack_track_missing(
    app: AppHandle,
    game: String,
    pack: Modpack,
    revision: String,
    ids: Vec<String>,
) -> Result<impl serde::Serialize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let documents = app
            .path()
            .document_dir()
            .map_err(|e| format!("MOD_IO: {e}"))?;
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| mods::require_game(lib, &game).map(|_| ()))?;
        let eligible = mods::preflight::missing(&game, &documents, &pack, &revision, &ids)?;
        with_library(&state, |lib| {
            mods::preflight::track(lib, &game, &pack, &revision, &eligible, ids.len())
        })
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 获取整合包历史；未找到整合包时返回 MOD_INVALID。
#[tauri::command]
pub fn modpack_history(
    state: LibState<'_>,
    game: String,
    name: String,
) -> Result<impl serde::Serialize, String> {
    with_library(&state, |lib| mods::history(lib, &game, &name))
}

/// 锁定当前修订。快照复制与校验在游戏库锁之外执行。
#[tauri::command]
pub async fn modpack_lock(
    app: AppHandle,
    game: String,
    name: String,
) -> Result<Vec<Modpack>, String> {
    let documents = app
        .path()
        .document_dir()
        .map_err(|e| format!("MOD_IO: {e}"))?;
    let (id, number, pack) = {
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| mods::lock_start(lib, &game, &name))?
    };
    tauri::async_runtime::spawn_blocking(move || {
        let locks = {
            let state: LibState<'_> = app.state();
            with_library(&state, |lib| {
                mods::lock_content(lib, &game, &documents, &pack)
            })?
        };
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| {
            mods::lock_finish(lib, &game, &id, number, locks)
        })
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 在库锁外检查目标修订，修订变化时需重新打开历史。
#[tauri::command]
pub async fn modpack_rollback_preview(
    app: AppHandle,
    game: String,
    name: String,
    number: u64,
) -> Result<impl serde::Serialize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let documents = app
            .path()
            .document_dir()
            .map_err(|e| format!("MOD_IO: {e}"))?;
        let state: LibState<'_> = app.state();
        let kind = with_library(&state, |lib| {
            mods::require_game(lib, &game).map(|(_, kind)| kind)
        })?;
        mods::update::preview_rollback(&game, kind, &documents, &name, number)
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 追加一条历史修订的恢复记录，返回当前整合包列表。
#[tauri::command]
pub fn modpack_rollback(
    state: LibState<'_>,
    game: String,
    name: String,
    number: u64,
    token: String,
) -> Result<Vec<Modpack>, String> {
    with_library(&state, |lib| {
        mods::rollback(lib, &game, &name, number, &token)
    })
}

/// 返回支持当前启用配置管理的游戏适配器。
#[tauri::command]
pub fn mods_adapters() -> impl serde::Serialize {
    mods::PROFILES
        .iter()
        .chain([&mods::CITIES])
        .collect::<Vec<_>>()
}

/// 获取游戏用户目录中的模组和已保存整合包，目录读取失败时返回 MOD_IO。
#[tauri::command]
pub async fn mods_state(app: AppHandle, game: String) -> Result<ModState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let documents_dir = app
            .path()
            .document_dir()
            .map_err(|e| format!("MOD_IO: {e}"))?;
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| mods::state(lib, &game, &documents_dir))
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 读取官启与本启动器共用的启用列表，配置损坏时由前端展示错误。
#[tauri::command]
pub async fn mods_active(
    app: AppHandle,
    game: String,
    known: Option<String>,
) -> Result<impl serde::Serialize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let documents = app
            .path()
            .document_dir()
            .map_err(|e| format!("MOD_IO: {e}"))?;
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| {
            mods::active(lib, &game, &documents, known.as_deref())
        })
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 仅在配置与页面快照一致时重排引用，失败后页面重新读取。
#[tauri::command]
pub async fn mods_reorder(
    app: AppHandle,
    game: String,
    known: Vec<String>,
    order: Vec<usize>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let documents = app
            .path()
            .document_dir()
            .map_err(|e| format!("MOD_IO: {e}"))?;
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| {
            mods::reorder(lib, &game, &documents, &known, &order)
        })
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 更新单个开关；引用变化时由页面重读。
#[tauri::command]
pub async fn mods_toggle(
    app: AppHandle,
    game: String,
    known: Vec<String>,
    enable_id: Option<String>,
    disable_index: Option<usize>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let documents = app
            .path()
            .document_dir()
            .map_err(|e| format!("MOD_IO: {e}"))?;
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| {
            mods::toggle(
                lib,
                &game,
                &documents,
                &known,
                enable_id.as_deref(),
                disable_index,
            )
        })
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 按游戏与模组 ID 打开安装目录，缺失时由页面提示重新扫描。
#[tauri::command]
pub async fn mods_open_folder(app: AppHandle, game: String, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let documents = app
            .path()
            .document_dir()
            .map_err(|e| format!("MOD_IO: {e}"))?;
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| {
            mods::files::open_folder(lib, &game, &documents, &id)
        })
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 删除独立本地项或退订 Steam 项。复制和等待 Steam 回执不占用游戏库锁。
#[tauri::command]
pub async fn mods_remove(
    app: AppHandle,
    game: String,
    id: String,
    known: Vec<String>,
    keep_local: bool,
) -> Result<Option<Vec<String>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let docs = app
            .path()
            .document_dir()
            .map_err(|e| format!("MOD_IO: {e}"))?;
        let state: LibState<'_> = app.state();
        let Some(number) = id.strip_prefix("steam:") else {
            return with_library(&state, |lib| {
                mods::files::delete_local(lib, &game, &docs, &id, &known)
            })
            .map(|_| None);
        };
        if !mods::manifest::numeric_id(number) {
            return Err("MOD_INVALID: 工坊编号无效".into());
        }
        let kind = with_library(&state, |lib| {
            mods::require_game(lib, &game).map(|(_, kind)| kind)
        })?;
        let account = crate::domain::account::workshop_subscriptions;
        let item = number
            .parse::<u64>()
            .map_err(|_| "MOD_INVALID: 工坊编号无效")?;
        if !account(kind.app_id(), None)?.iter().any(|s| s == number) {
            return Err("MOD_MISSING: 未订阅此条目".into());
        }
        let local = keep_local
            .then(|| mods::files::backup(kind, &docs, number))
            .transpose()?;
        let (change, title) = with_library(&state, |lib| {
            if mods::require_game(lib, &game)?.1 != kind {
                return Err("MOD_INVALID: 游戏已切换".into());
            }
            mods::files::prepare_unsubscribe(lib, &game, &docs, &id, &known, local.as_deref())
        })?;
        match account(
            kind.app_id(),
            Some(crate::domain::account::WorkshopChange::Unsubscribe(item)),
        ) {
            Ok(ids) => {
                if let Err(e) = with_library(&state, |_| {
                    mods::online::remember(kind, number, title.as_deref())
                }) {
                    log::warn!("工坊退订记录写入失败：{e}");
                }
                if let Err(error) = mods::files::cleanup(kind, &docs, number) {
                    log::warn!("退订后保留注册文件：{error}");
                }
                Ok(Some(ids))
            }
            Err(error) => {
                if let Some(change) = change {
                    with_library(&state, |_| change.rollback())?;
                }
                Err(format!("MOD_UNSUBSCRIBE_FAILED: {error}"))
            }
        }
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 以二进制响应发送 Steam 预览图，失败由页面保留首字。
#[tauri::command]
pub async fn mods_workshop_preview(url: String) -> Result<tauri::ipc::Response, String> {
    mods::online::preview(&url)
        .await
        .map(tauri::ipc::Response::new)
}

/// 在库锁外查询当前游戏的工坊，客户端不可用时由页面保留链接查询。
#[tauri::command]
pub async fn mods_workshop_search(
    app: AppHandle,
    game: String,
    query: String,
    sort: mods::online::WorkshopSort,
    page: u32,
    tag: String,
) -> Result<mods::online::WorkshopPage, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state: LibState<'_> = app.state();
        let kind = with_library(&state, |lib| {
            mods::require_game(lib, &game).map(|(_, kind)| kind)
        })?;
        mods::online::search(kind, &query, sort, page, &tag)
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 订阅不改启用配置或整合包，返回当前账号订阅 ID；失败时保留网页入口。
#[tauri::command]
pub async fn mods_subscribe(
    app: AppHandle,
    game: String,
    id: String,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state: LibState<'_> = app.state();
        let kind = with_library(&state, |lib| {
            mods::require_game(lib, &game).map(|(_, kind)| kind)
        })?;
        let gate = super::workshop::gate(kind.app_id());
        let _guard = gate.lock().unwrap();
        subscribe(&app, &game, &id, kind, None)
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 批次在提交每一项前重新核对实例，手动订阅复用同一平台校验。
pub(super) fn subscribe(
    app: &AppHandle,
    game: &str,
    id: &str,
    kind: mods::Kind,
    instance: Option<(&str, &str)>,
) -> Result<Vec<String>, String> {
    let state: LibState<'_> = app.state();
    if !mods::manifest::numeric_id(id) {
        return Err("MOD_INVALID: 工坊编号无效".into());
    }
    let item = id.parse::<u64>().map_err(|_| "MOD_INVALID: 工坊编号无效")?;
    let details = mods::online::lookup_in_game(id, kind.app_id(), kind.storage_id())
        .map_err(|e| format!("MOD_SUBSCRIBE_FAILED: {e}"))?;
    with_library(&state, |lib| {
        if mods::require_game(lib, game)?.1 != kind
            || instance.is_some_and(|(id, _)| {
                !lib.items
                    .iter()
                    .any(|i| i.name == game && i.instance.instance_id == id)
            })
        {
            return Err("MOD_INVALID: 游戏已切换".into());
        }
        Ok(())
    })?;
    if instance.is_some_and(|(_, task)| super::workshop::cancelled(task)) {
        return Ok(vec![]);
    }
    let ids = crate::domain::account::workshop_subscriptions(
        kind.app_id(),
        Some(crate::domain::account::WorkshopChange::Subscribe(item)),
    )
    .map_err(|e| {
        if e.starts_with("MOD_UNSUPPORTED:") {
            e
        } else {
            format!("MOD_SUBSCRIBE_FAILED: {e}")
        }
    })?;
    if let Err(e) = with_library(&state, |_| {
        mods::online::remember(kind, id, Some(&details.title))
    }) {
        log::warn!("工坊订阅记录写入失败：{e}");
    }
    Ok(ids)
}

/// 只查询当前登录的 Steam 用户，失败时保留本机扫描结果。
#[tauri::command]
pub async fn mods_subscriptions(app: AppHandle, game: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state: LibState<'_> = app.state();
        let kind = with_library(&state, |lib| {
            mods::require_game(lib, &game).map(|(_, kind)| kind)
        })?;
        crate::domain::account::workshop_subscriptions(kind.app_id(), None)
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 切换游戏配置，校验或写入失败时保留旧列表并向调用方报错。
#[tauri::command]
pub async fn mods_apply(app: AppHandle, game: String, name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let documents = app
            .path()
            .document_dir()
            .map_err(|e| format!("MOD_IO: {e}"))?;
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| mods::apply(lib, &game, &documents, &name))
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 创建、改名或修改整合包；返回持久化后的列表。
#[tauri::command]
pub fn modpack_save(
    state: LibState<'_>,
    game: String,
    pack: Modpack,
    original_name: Option<String>,
) -> Result<Vec<Modpack>, String> {
    with_library(&state, |lib| {
        mods::save(lib, &game, pack, original_name.as_deref())
    })
}

/// 删除整合包记录，返回持久化后的列表。
#[tauri::command]
pub fn modpack_delete(
    state: LibState<'_>,
    game: String,
    name: String,
) -> Result<Vec<Modpack>, String> {
    with_library(&state, |lib| mods::remove(lib, &game, &name))
}

/// 查询或切换游戏模组目录，迁移前后复用游戏库锁。失败时前端保留原选择。
#[tauri::command]
pub async fn mods_paths(
    app: AppHandle,
    game: String,
    action: mods::paths::Action,
    webview: tauri::Webview,
    progress: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<mods::paths::State, String> {
    use mods::paths::Action;
    let progress = progress.map(|id| id.channel_on::<_, u64>(webview));
    let picked = if matches!(action, Action::Add) {
        dialogs::pick_mod(&app, "folder")
            .await
            .map(std::path::PathBuf::from)
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let documents = app
            .path()
            .document_dir()
            .map_err(|e| format!("MOD_IO: {e}"))?;
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| {
            let (item, kind) = mods::require_game(lib, &game)?;
            let profile = kind.profile()?;
            if matches!(action, Action::Migrate { .. } | Action::Preview { .. }) {
                mods::game_config::ensure_writable(lib)?;
                crate::domain::launcher::ensure_stopped(Path::new(&item.executable_path))?;
            }
            mods::paths::execute(
                profile,
                &profile.data_dir(&documents),
                action,
                picked,
                |bytes| {
                    if let Some(channel) = &progress {
                        if let Err(e) = channel.send(bytes) {
                            crate::logging::warn("mods", &e.to_string());
                        }
                    }
                },
            )
        })
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 选择并导入模组；取消返回 None，安装完成返回新模组 ID。
#[tauri::command]
pub async fn mods_import(
    app: AppHandle,
    game: String,
    source_type: String,
    local_name: Option<String>,
    paradox_id: Option<String>,
) -> Result<Option<String>, String> {
    if !matches!(source_type.as_str(), "folder" | "zip") {
        return Err("MOD_INVALID: 模组来源类型无效".into());
    }
    let Some(path) = dialogs::pick_mod(&app, &source_type).await else {
        return Ok(None);
    };
    let documents = app
        .path()
        .document_dir()
        .map_err(|e| format!("MOD_IO: {e}"))?;
    tauri::async_runtime::spawn_blocking(move || {
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| {
            mods::import_mod(
                lib,
                &game,
                &documents,
                Path::new(&path),
                local_name.as_deref(),
                paradox_id.as_deref(),
            )
        })
        .map(Some)
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 预检用户选择的清单，取消选择时返回空值。
#[tauri::command]
pub async fn modpack_preview(
    app: AppHandle,
    game: String,
    pack: Modpack,
) -> Result<Option<impl serde::Serialize>, String> {
    let Some(path) = dialogs::pick_modpack(&app).await else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let documents = app
            .path()
            .document_dir()
            .map_err(|e| format!("MOD_IO: {e}"))?;
        let state: LibState<'_> = app.state();
        let kind = with_library(&state, |lib| {
            mods::require_game(lib, &game).map(|(_, kind)| kind)
        })?;
        mods::update::preview(&game, kind, &documents, &pack, Path::new(&path)).map(Some)
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 应用一次预览；文件或目标修订变化时要求重新比较。
#[tauri::command]
pub async fn modpack_update(
    app: AppHandle,
    game: String,
    token: String,
    unlock: bool,
    copy_name: Option<String>,
) -> Result<Modpack, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| {
            mods::update::apply(
                lib,
                &game,
                &token,
                unlock,
                copy_name,
                &app.path()
                    .document_dir()
                    .map_err(|e| format!("MOD_IO: {e}"))?,
            )
        })
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 导入选中的整合包；取消返回 None。
#[tauri::command]
pub async fn modpack_import(
    app: AppHandle,
    game: String,
    compare_existing: Option<bool>,
) -> Result<Option<serde_json::Value>, String> {
    let Some(path) = dialogs::pick_modpack(&app).await else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let state: LibState<'_> = app.state();
        if compare_existing.unwrap_or(false) {
            let kind = with_library(&state, |lib| {
                mods::require_game(lib, &game).map(|(_, kind)| kind)
            })?;
            let documents = app
                .path()
                .document_dir()
                .map_err(|e| format!("MOD_IO: {e}"))?;
            if let Some(report) =
                mods::update::collision(&game, kind, &documents, Path::new(&path))?
            {
                return serde_json::to_value(report)
                    .map(Some)
                    .map_err(|e| format!("MOD_IO: {e}"));
            }
        }
        let pack = with_library(&state, |lib| {
            mods::import_pack(lib, &game, Path::new(&path))
        })?;
        serde_json::to_value(pack)
            .map(Some)
            .map_err(|e| format!("MOD_IO: {e}"))
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 导出整合包；取消返回 false。
#[tauri::command]
pub async fn modpack_export(
    app: AppHandle,
    state: LibState<'_>,
    game: String,
    name: String,
    references_only: Option<bool>,
    expected_revision: Option<mods::revisions::Revision>,
) -> Result<bool, String> {
    let Some(path) = dialogs::save_modpack(&app).await else {
        return Ok(false);
    };
    with_library(&state, |lib| {
        mods::export_pack(
            lib,
            &game,
            &name,
            Path::new(&path),
            references_only.unwrap_or(false),
            expected_revision.as_ref(),
        )
    })?;
    Ok(true)
}

/// 查询 Steam 公开条目详情；失败返回 MOD_IO 或 MOD_INVALID。
#[tauri::command]
pub async fn mods_workshop_lookup(
    game: String,
    id: String,
) -> Result<mods::online::WorkshopDetails, String> {
    tauri::async_runtime::spawn_blocking(move || mods::online::lookup(&game, &id))
        .await
        .map_err(|e| format!("MOD_IO: {e}"))?
}

/// 打开官方模组来源页面；只接受已知来源和数字 ID。
#[tauri::command]
pub fn mods_open_page(game: String, source: String, id: Option<String>) -> Result<(), String> {
    mods::online::open_page(&game, &source, id.as_deref())
}

/// 读取或应用 DLC 与内置选项。配置变化时拒绝写入，前端提示刷新。
#[tauri::command]
pub(crate) async fn game_options(
    app: AppHandle,
    game: String,
    change: Option<mods::game_options::Change>,
) -> Result<mods::game_options::Options, String> {
    let documents = app
        .path()
        .document_dir()
        .map_err(|e| format!("MOD_IO: {e}"))?;
    tauri::async_runtime::spawn_blocking(move || {
        let state: LibState<'_> = app.state();
        with_library(&state, |lib| {
            mods::game_options::query(lib, &game, &documents, change, super::saves::ensure_stopped)
        })
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}
#[tauri::command]
pub async fn collections(
    app: AppHandle,
    game: String,
    request: mods::collections::Request,
) -> Result<serde_json::Value, String> {
    use mods::collections::Request;
    if let Request::Transfer { hash, cancel } = &request {
        return mods::collections::remote::status(hash, *cancel);
    }
    if let Request::Discard { token } = &request {
        mods::collections::offline::discard(token);
        return Ok(serde_json::Value::Null);
    }
    if matches!(request, Request::PickCover) {
        let Some(path) = dialogs::pick_collection_cover(&app).await else {
            return Ok(serde_json::Value::Null);
        };
        return tauri::async_runtime::spawn_blocking(move || {
            mods::collections::metadata::thumbnail(Path::new(&path)).map(serde_json::Value::String)
        })
        .await
        .map_err(|e| format!("MOD_IO: {e}"))?;
    }
    let save = matches!(
        request,
        Request::Export { .. }
            | Request::Author {
                operation: mods::collections::author::Action::Export { .. }
            }
    );
    let path = if save || matches!(request, Request::Preview) {
        let Some(path) = dialogs::collection_path(&app, save).await else {
            return Ok(serde_json::Value::Null);
        };
        Some(std::path::PathBuf::from(path))
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let state: LibState<'_> = app.state();
        let kind = with_library(&state, |lib| {
            mods::require_game(lib, &game).map(|(_, kind)| kind)
        })?;
        if matches!(request, Request::Environment) {
            let exe = with_library(&state, |lib| {
                mods::require_game(lib, &game).map(|(app, _)| app.executable_path.clone())
            })?;
            let version = crate::domain::library::version_label_for(&exe);
            return Ok(serde_json::json!({"gameId":kind.storage_id(),"version":version,"debug":crate::domain::launcher::supports_debug(Path::new(&exe))}));
        }
        if let (Request::Preview, Some(path)) = (&request, &path) {
            return mods::collections::offline::preview(path, kind.storage_id());
        }
        if save || matches!(request, Request::Check { .. } | Request::History { .. }) {
            return mods::collections::run(kind, request, path.as_deref(), None);
        }
        let stage = match &request {
            Request::Install {
                bundle,
                token: Some(token),
                ..
            } => Some(mods::collections::offline::stage(bundle, token)?),
            _ => None,
        };
        with_library(&state, |lib| {
            let (item, current) = mods::require_game(lib, &game)?;
            if let Request::Settings{settings,..}=&request{settings.validate(Path::new(&item.executable_path),current)?;}
            if current != kind {
                return Err("MOD_INVALID: 游戏已变更".into());
            }
            mods::collections::run(kind, request, None, stage)
        })
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}
