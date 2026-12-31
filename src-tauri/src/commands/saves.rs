//! 将游戏存档命令路由到已登记的游戏。外部文件通过原生对话框选择。

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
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
                    folders.copy_cloud(&file, &revision)?;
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

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub(crate) enum BatchOperation {
    Backup,
    Restore,
    Delete,
    Recycle,
    CopyCloud,
    ExportLocal,
    ExportBackup,
    ExportCloud,
}

#[derive(Deserialize)]
pub(crate) struct SaveTarget {
    file: String,
    revision: String,
}

#[derive(Serialize)]
struct Failure {
    file: String,
    code: String,
}

#[derive(Default, Serialize)]
pub(crate) struct BatchResult {
    succeeded: usize,
    failures: Vec<Failure>,
}

impl BatchOperation {
    fn apply(
        self,
        folders: &SaveFolders,
        target: &SaveTarget,
        export_dir: Option<&Path>,
        guard: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let SaveTarget { file, revision } = target;
        match self {
            Self::Backup => folders.copy(
                &folders.checked(false, file, revision)?,
                Destination::Backup,
            ),
            Self::Restore => {
                guard()?;
                folders.copy(
                    &folders.checked(true, file, revision)?,
                    Destination::Library,
                )
            }
            Self::Delete => {
                guard()?;
                folders.delete_local(file, revision)
            }
            Self::Recycle => folders.recycle_backup(file, revision),
            Self::CopyCloud => {
                guard()?;
                folders.copy_cloud(file, revision)
            }
            Self::ExportLocal | Self::ExportBackup | Self::ExportCloud => {
                let path = if matches!(self, Self::ExportCloud) {
                    folders.cloud_source(file, revision)?
                } else {
                    folders.checked(matches!(self, Self::ExportBackup), file, revision)?
                };
                folders.copy(
                    &path,
                    Destination::ExportDirectory(
                        export_dir.ok_or_else(|| save_io("未选择导出目录"))?,
                    ),
                )
            }
        }
    }
}

fn run_batch(
    files: Vec<SaveTarget>,
    mut apply: impl FnMut(&SaveTarget) -> Result<(), String>,
) -> BatchResult {
    let mut result = BatchResult::default();
    for target in files {
        match apply(&target) {
            Ok(()) => result.succeeded += 1,
            Err(reason) => result.failures.push(Failure {
                file: target.file,
                code: reason
                    .split_once(':')
                    .map_or("SAVE_IO", |(code, _)| code)
                    .to_owned(),
            }),
        }
    }
    result
}

/// 单个备份也走相同的回收流程。取消选目录返回 None，部分失败按文件返回，调用方仅重试失败项。
#[tauri::command]
pub(crate) async fn game_saves_batch(
    app: AppHandle,
    name: String,
    operation: BatchOperation,
    files: Vec<SaveTarget>,
) -> Result<Option<BatchResult>, String> {
    let mut names = std::collections::HashSet::new();
    if files.is_empty() || files.iter().any(|entry| !names.insert(&entry.file)) {
        return Err(save_io("请选择存档且不要重复提交"));
    }
    let documents = app.path().document_dir().map_err(save_io)?;
    let executable = with_library(&app.state(), |lib| {
        lib.items
            .iter()
            .find(|item| item.name == name)
            .map(|item| item.executable_path.clone())
            .ok_or_else(|| "APP_NOT_FOUND: 游戏已移走".to_owned())
    })?;
    let export_dir = if matches!(
        operation,
        BatchOperation::ExportLocal | BatchOperation::ExportBackup | BatchOperation::ExportCloud
    ) {
        let Some(dir) = dialogs::pick_folder(&app).await else {
            return Ok(None);
        };
        Some(PathBuf::from(dir))
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let state: LibState<'_> = app.state();
        // 每个文件独立持锁，让启动与目录变更能在文件之间生效。
        run_batch(files, |target| {
            with_library(&state, |lib| {
                if !lib
                    .items
                    .iter()
                    .any(|item| item.name == name && item.executable_path == executable)
                {
                    return Err("APP_NOT_FOUND: 游戏已移走".into());
                }
                let folders = SaveFolders::for_app(&executable, &documents)?
                    .ok_or_else(|| save_io("游戏不支持存档管理"))?;
                operation.apply(&folders, target, export_dir.as_deref(), || {
                    ensure_stopped(&executable)
                })
            })
        })
    })
    .await
    .map(Some)
    .map_err(save_io)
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

#[test]
fn batch_reports_failures_without_repeating_completed_items() {
    let files = ["one", "missing", "two"].map(|file| SaveTarget {
        file: file.into(),
        revision: "1".into(),
    });
    let result = run_batch(files.into(), |target| {
        if target.file == "missing" {
            return Err("SAVE_CHANGED: 文件已变化".into());
        }
        Ok(())
    });
    assert_eq!(result.succeeded, 2);
    assert_eq!(result.failures.len(), 1);
    assert_eq!(result.failures[0].file, "missing");
    assert_eq!(result.failures[0].code, "SAVE_CHANGED");
}
