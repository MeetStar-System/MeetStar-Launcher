//! 文件与目录选择、单实例激活确认，使用原生对话框。
//! 过滤器扩展名按调用场景各配一档。

use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

/// 异步询问是否激活已有实例。取消或关闭时回调收到 false。
pub fn confirm_activation<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    done: impl FnOnce(bool) + Send + 'static,
) {
    let english = app
        .try_state::<crate::domain::library::SharedLibrary>()
        .and_then(|lib| {
            lib.try_lock()
                .ok()
                .map(|guard| guard.appearance.locale == "en-US")
        })
        .unwrap_or(false);
    let message = if english {
        "MeetStar Launcher is already running. Bring its window to the front?"
    } else {
        "MeetStar Launcher 已在运行，是否激活主窗口并切换到前台？"
    };
    app.dialog()
        .message(message)
        .title("MeetStar Launcher")
        .buttons(tauri_plugin_dialog::MessageDialogButtons::YesNo)
        .show(done);
}

/// 选可执行文件；用户取消时返回 None。
pub async fn pick_executable(app: &AppHandle) -> Option<String> {
    pick_file(app, "选择可执行文件", &["exe", "lnk"]).await
}

/// 选工作目录；用户取消时返回 None。
pub async fn pick_folder(app: &AppHandle) -> Option<String> {
    let folder = app
        .dialog()
        .file()
        .set_title("选择工作目录")
        .blocking_pick_folder();
    folder.map(|p| p.to_string())
}

/// 选一张图标图片；用户取消时返回 None。
pub async fn pick_image(app: &AppHandle) -> Option<String> {
    pick_file(app, "选择图标", &["png", "ico", "jpg", "jpeg", "webp"]).await
}

/// 壁纸图片单独一档：只收常见位图格式，不让用户选中 ico 之类会被缩放的源。
pub async fn pick_wallpaper(app: &AppHandle) -> Option<String> {
    pick_file(app, "选择背景图", &["png", "jpg", "jpeg", "webp", "bmp"]).await
}

/// 选插件包；用户取消时返回 None。
pub async fn pick_plugin(app: &AppHandle) -> Option<String> {
    pick_file(app, "选择插件包", &["mslplugin"]).await
}

async fn pick_file(app: &AppHandle, title: &str, patterns: &[&str]) -> Option<String> {
    let builder = app
        .dialog()
        .file()
        .set_title(title)
        .add_filter(title, patterns);

    // plugin-dialog 的 pick_file 是回调风格；包成 future 等单次回调必然到来的结果
    let (tx, rx) = std::sync::mpsc::channel();
    builder.pick_file(move |path| {
        let _ = tx.send(path);
    });
    rx.recv().ok().flatten().map(|p| p.to_string())
}

/// 选择本地模组来源，取消时返回 None。
pub async fn pick_mod(app: &AppHandle, source_type: &str) -> Option<String> {
    if source_type == "folder" {
        app.dialog()
            .file()
            .set_title("选择模组目录")
            .blocking_pick_folder()
            .map(|path| path.to_string())
    } else {
        pick_file(app, "选择模组 ZIP", &["zip"]).await
    }
}

/// 选择社区模组包文件，取消时返回 None。
pub async fn pick_modpack(app: &AppHandle) -> Option<String> {
    pick_file(app, "导入模组包", &["mslmodpack"]).await
}

/// 选择模组包导出路径，取消时返回 None。
pub async fn save_modpack(app: &AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .set_title("导出模组包")
        .set_file_name("modpack.mslmodpack")
        .add_filter("MSL 模组包", &["mslmodpack"])
        .blocking_save_file()
        .map(|path| path.to_string())
}

/// 用户取消时返回空值，导出入口跳过写入。
pub async fn save_log(app: &AppHandle, name: &str) -> Option<String> {
    app.dialog()
        .file()
        .set_title("导出日志")
        .set_file_name(name)
        .blocking_save_file()
        .map(|p| p.to_string())
}

/// 选择要导入的存档；取消时保留现有文件。
pub(crate) async fn pick_save(app: &AppHandle, extension: &str) -> Option<String> {
    pick_file(app, "导入存档", &[extension]).await
}

/// 选择导出文件路径；文件已存在时由存档服务拒绝覆盖。
pub(crate) async fn export_save(app: &AppHandle, name: &str, extension: &str) -> Option<String> {
    app.dialog()
        .file()
        .set_title("导出存档")
        .set_file_name(name)
        .add_filter("游戏存档", &[extension])
        .blocking_save_file()
        .map(|path| path.to_string())
}

pub async fn collection_path(app: &AppHandle, save: bool) -> Option<String> {
    if save {
        app.dialog()
            .file()
            .set_title("导出整合包")
            .set_file_name("collection.mslpack")
            .add_filter("MSL", &["mslpack"])
            .blocking_save_file()
            .map(|p| p.to_string())
    } else {
        pick_file(app, "安装整合包", &["mslpack"]).await
    }
}

pub async fn pick_collection_cover(app: &AppHandle) -> Option<String> {
    pick_file(app, "选择整合包封面", &["png", "jpg", "jpeg"]).await
}

/// 取消导出时返回空，不接受前端提供的路径。
pub(crate) async fn save_diagnostics(app: &AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .set_title("导出诊断报告")
        .set_file_name("MSL-diagnostics.json")
        .blocking_save_file()
        .map(|p| p.to_string())
}
