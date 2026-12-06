//! 文件与目录选择，走 tauri-plugin-dialog 的原生对话框（宿主窗口模态）。
//! 过滤器扩展名按调用场景各配一档。

use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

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
