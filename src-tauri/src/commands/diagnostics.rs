//! 诊断命令只接受库中的实例标识与固定目录类型。报告必须通过原生保存对话框写入。
use crate::{
    commands::{with_library, LibState},
    domain::{diagnostics as service, instances, library::GameItem, mods},
};
use tauri::{AppHandle, Manager};

fn item(app: &AppHandle, name: &str, id: Option<&str>) -> Result<GameItem, String> {
    let state: LibState<'_> = app.state();
    with_library(&state, |lib| instances::resolve(lib, name, id).cloned())
}
/// 库锁外执行只读检查。
#[tauri::command]
pub(crate) async fn diagnostics_run(
    app: AppHandle,
    name: String,
    instance_id: Option<String>,
) -> Result<service::Snapshot, String> {
    let game = item(&app, &name, instance_id.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || {
        service::run(game, app.path().document_dir().ok().as_deref())
    })
    .await
    .map_err(|e| e.to_string())
}
/// 未执行检查时返回空。
#[tauri::command]
pub(crate) fn diagnostics_snapshot(
    app: AppHandle,
    name: String,
    instance_id: Option<String>,
) -> Result<Option<service::Snapshot>, String> {
    Ok(service::snapshot(
        &item(&app, &name, instance_id.as_deref())?
            .instance
            .instance_id,
    ))
}
/// 只打开游戏安装目录或适配器对应的用户目录。
#[tauri::command]
pub(crate) fn diagnostics_open(
    app: AppHandle,
    name: String,
    instance_id: Option<String>,
    target: String,
) -> Result<(), String> {
    let game = item(&app, &name, instance_id.as_deref())?;
    let path = match target.as_str() {
        "game" => std::path::Path::new(&game.executable_path)
            .parent()
            .map(|p| p.to_owned()),
        "config" => mods::game_kind(&game.executable_path).and_then(|k| {
            Some(mods::game_config::source(
                k,
                &app.path().document_dir().ok()?,
            ))
        }),
        _ => None,
    }
    .ok_or("INVALID_PARAMS: 目录不可用")?;
    mods::open_directory(&path)
}
/// 取消时返回 false，不替换已有文件。
#[tauri::command]
pub(crate) async fn diagnostics_export(
    app: AppHandle,
    name: String,
    instance_id: Option<String>,
) -> Result<bool, String> {
    use std::io::Write;
    let bytes = service::export(
        &item(&app, &name, instance_id.as_deref())?
            .instance
            .instance_id,
    )?;
    let Some(path) = crate::domain::dialogs::save_diagnostics(&app).await else {
        return Ok(false);
    };
    let mut file = std::fs::File::create_new(path).map_err(|e| format!("CONFIG_IO: {e}"))?;
    file.write_all(&bytes)
        .map_err(|e| format!("CONFIG_IO: {e}"))?;
    Ok(true)
}
/// 清空可再生的内存图片缓存，下次请求重新加载。
#[tauri::command]
pub(crate) fn diagnostics_reset() {
    crate::domain::artwork::reset_cache()
}
