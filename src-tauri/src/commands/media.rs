//! 资源类命令：美术图、封面、头像与本机图片读取。
//!
//! 这些命令只读，不持有库状态锁；失败返回 None，由前端回退占位。

/// 读取游戏背景图或 Steam PNG 标题图；缺图时前端回退到封面或文字标题。
#[tauri::command]
pub fn artwork_get(
    executable_path: String,
    locale: Option<String>,
    logo: Option<bool>,
) -> Option<Vec<u8>> {
    if logo.unwrap_or(false) {
        crate::domain::artwork::get_logo(&executable_path, locale.as_deref())
    } else {
        crate::domain::artwork::get_artwork(&executable_path, locale.as_deref())
    }
}

/// 游戏封面 JPEG 字节；没有时返回 None。
#[tauri::command]
pub fn cover_get(name: String) -> Option<Vec<u8>> {
    crate::domain::covers::for_title(&name)
}

/// Cravatar 头像 URL；邮箱为空或打码时返回 None。
#[tauri::command]
pub fn avatar_resolve(email: Option<String>, size: f64) -> Option<String> {
    crate::domain::avatar::resolve(email.as_deref(), size)
}

/// 从本机文件读一张图；读不到或路径非法时返回 None。
#[tauri::command]
pub fn image_read(path: Option<String>) -> Option<Vec<u8>> {
    crate::domain::avatar::try_load_image(path.as_deref())
}
