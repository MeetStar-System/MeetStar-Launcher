//! 将游戏存档命令路由到已登记的游戏。外部文件通过原生对话框选择。

use std::path::{Path, PathBuf};

use serde::Deserialize;
use tauri::{AppHandle, Manager};

use crate::commands::{with_library, LibState};
use crate::domain::{
    dialogs, launcher,
    saves::{save_io, Destination, SaveFolders, SaveLibrary},
};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum Action {
    List,
    Details,
    Open,
    ChooseDirectory,
    ResetDirectory,
    Import,
    Backup {
        file: String,
        revision: String,
    },
    Restore {
        file: String,
        revision: String,
    },
    Rename {
        file: String,
        revision: String,
        stem: String,
    },
    Duplicate {
        file: String,
        revision: String,
        stem: String,
    },
    Delete {
        file: String,
        revision: String,
    },
    CopyCloud {
        file: String,
        revision: String,
    },
    Export {
        #[serde(default)]
        cloud: bool,
        file: String,
        revision: String,
        backup: bool,
    },
}

/// 用户取消对话框或游戏未登记时返回 None，调用方保留已加载列表。
#[tauri::command]
pub(crate) async fn game_saves(
    app: AppHandle,
    name: String,
    action: Action,
) -> Result<Option<SaveLibrary>, String> {
    let documents_dir = app.path().document_dir().map_err(save_io)?;
    let state: LibState<'_> = app.state();
    let (executable_path, extension) = with_library(&state, |lib| {
        let item = lib
            .items
            .iter()
            .find(|item| item.name == name)
            .ok_or("APP_NOT_FOUND: 游戏已移走")?;
        Ok((
            item.executable_path.clone(),
            SaveFolders::for_app(&item.executable_path, &documents_dir)?
                .map(|folders| folders.extension()),
        ))
    })?;
    let Some(extension) = extension else {
        return Ok(None);
    };
    let chosen = match &action {
        Action::ChooseDirectory => dialogs::pick_folder(&app).await,
        Action::Import => dialogs::pick_save(&app, extension).await,
        Action::Export { file, .. } => {
            let file = Path::new(file)
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("save");
            dialogs::export_save(&app, file, extension).await
        }
        _ => None,
    };
    if matches!(
        action,
        Action::ChooseDirectory | Action::Import | Action::Export { .. }
    ) && chosen.is_none()
    {
        return Ok(None);
    }

    tauri::async_runtime::spawn_blocking(move || {
        if matches!(action, Action::List | Action::Details) {
            let Some(folders) = SaveFolders::for_app(&executable_path, &documents_dir)? else {
                return Ok(None);
            };
            return folders.list(matches!(action, Action::Details)).map(Some);
        }

        let state: LibState<'_> = app.state();
        with_library(&state, |lib| {
            let item = lib
                .items
                .iter()
                .find(|item| item.name == name && item.executable_path == executable_path)
                .ok_or("APP_NOT_FOUND: 游戏条目已变更")?;
            let Some(mut folders) = SaveFolders::for_app(&item.executable_path, &documents_dir)?
            else {
                return Ok(None);
            };
            let rename = matches!(action, Action::Rename { .. });
            match action {
                Action::Rename {
                    file,
                    revision,
                    stem,
                }
                | Action::Duplicate {
                    file,
                    revision,
                    stem,
                } => {
                    ensure_stopped(&executable_path)?;
                    folders.edit_local(&file, &revision, &stem, rename)?;
                }
                Action::Delete { file, revision } => {
                    ensure_stopped(&executable_path)?;
                    folders.delete_local(&file, &revision)?;
                }
                Action::CopyCloud { file, revision } => {
                    ensure_stopped(&executable_path)?;
                    let path = folders.cloud_source(&file, &revision)?;
                    let root = if file.contains('/') {
                        path.parent().and_then(Path::parent)
                    } else {
                        path.parent()
                    }
                    .ok_or_else(|| save_io("云缓存路径无效"))?;
                    folders.copy(&path, Destination::Cloud(root))?;
                }
                Action::List | Action::Details => {}
                Action::Open => {
                    return crate::domain::mods::open_directory(&folders.directory)
                        .map(|_| None)
                        .map_err(save_io)
                }
                Action::ChooseDirectory => folders.set_directory(chosen.map(PathBuf::from))?,
                Action::ResetDirectory => folders.set_directory(None)?,
                Action::Import => {
                    ensure_stopped(&executable_path)?;
                    if let Some(path) = chosen {
                        folders.copy(Path::new(&path), Destination::Library)?;
                    }
                }
                Action::Backup { file, revision } => {
                    let path = folders.checked(false, &file, &revision)?;
                    folders.copy(&path, Destination::Backup)?;
                }
                Action::Restore { file, revision } => {
                    ensure_stopped(&executable_path)?;
                    let path = folders.checked(true, &file, &revision)?;
                    folders.copy(&path, Destination::Library)?;
                }
                Action::Export {
                    file,
                    revision,
                    backup,
                    cloud,
                } => {
                    let path = if cloud {
                        folders.cloud_source(&file, &revision)?
                    } else {
                        folders.checked(backup, &file, &revision)?
                    };
                    if let Some(destination) = chosen {
                        folders.copy(&path, Destination::Export(Path::new(&destination)))?;
                    }
                    return Ok(None);
                }
            }
            folders.list(false).map(Some)
        })
    })
    .await
    .map_err(save_io)?
}

/// 查找已由 MSL 或其他入口启动的同名游戏进程，运行时拒绝修改或继续。
pub(crate) fn ensure_stopped(executable_path: &str) -> Result<(), String> {
    let path = Path::new(executable_path);
    launcher::ensure_stopped(path)?;
    let stem = path
        .file_stem()
        .and_then(|name| name.to_str())
        .ok_or_else(|| save_io("可执行文件名无效"))?;
    if launcher::process_exists(stem).map_err(save_io)? {
        return Err("APP_ALREADY_RUNNING: 游戏正在运行".into());
    }
    Ok(())
}

/// 返回游戏所记录的续玩目标。当前环境未验证或存档无效时返回 None。
#[tauri::command]
pub(crate) async fn game_resume_target(
    app: AppHandle,
    name: String,
) -> Result<Option<crate::domain::saves::ResumeSave>, String> {
    let documents_dir = app.path().document_dir().map_err(save_io)?;
    let state: LibState<'_> = app.state();
    let (executable_path, arguments) = with_library(&state, |lib| {
        let item = lib
            .items
            .iter()
            .find(|item| item.name == name)
            .ok_or("APP_NOT_FOUND: 游戏已移走")?;
        Ok((item.executable_path.clone(), item.arguments.clone()))
    })?;
    tauri::async_runtime::spawn_blocking(move || {
        Ok(crate::domain::saves::resume_target(
            &executable_path,
            arguments.as_deref(),
            &documents_dir,
        ))
    })
    .await
    .map_err(save_io)?
}
