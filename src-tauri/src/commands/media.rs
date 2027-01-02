//! 资源类命令：美术图、封面、头像与本机图片读取。
//!
//! Steam 公告只在读取游戏路径时持有库锁。网络请求与系统浏览器调用在锁外执行。

/// 读取库内游戏的公告。未安装时返回空列表，请求失败且无缓存时由前端提供重试。
#[tauri::command]
pub async fn steam_news(
    app: tauri::AppHandle,
    name: String,
    locale: Option<String>,
) -> Result<Vec<crate::domain::news::Item>, String> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || {
        let path = super::with_library(&app.state(), |lib| {
            lib.items
                .iter()
                .find(|item| item.name == name)
                .map(|item| item.executable_path.clone())
                .ok_or_else(|| format!("APP_NOT_FOUND: {name}"))
        })?;
        let cache_dir = app
            .path()
            .app_cache_dir()
            .map_err(|error| {
                crate::logging::warn("news", &error.to_string());
            })
            .ok();
        crate::domain::news::load(&path, locale.as_deref(), cache_dir.as_deref())
            .map_err(|e| format!("STEAM_NEWS_UNAVAILABLE: {e}"))
    })
    .await
    .map_err(|e| format!("STEAM_NEWS_UNAVAILABLE: {e}"))?
}

/// 仅打开已获取的公告，失败时由前端提示用户。
#[tauri::command]
pub fn steam_news_open(gid: String, locale: Option<String>) -> Result<(), String> {
    crate::domain::news::open(&gid, locale.as_deref())
        .map_err(|e| format!("STEAM_NEWS_OPEN_FAILED: {e}"))
}

/// 读取游戏背景、标题图或库内游戏的小图标。缺图时前端回退到封面或文字标题。
#[tauri::command]
pub async fn artwork_get(
    app: tauri::AppHandle,
    executable_path: String,
    locale: Option<String>,
    logo: Option<bool>,
    icon: Option<bool>,
) -> Option<Vec<u8>> {
    if icon.unwrap_or(false) {
        use tauri::Manager;
        let in_library = super::with_library(&app.state(), |lib| {
            Ok(lib
                .items
                .iter()
                .any(|item| item.executable_path == executable_path))
        })
        .unwrap_or_else(|error| {
            log::warn!("读取游戏图标时访问游戏库失败：{error}");
            false
        });
        if !in_library {
            return None;
        }
        return tauri::async_runtime::spawn_blocking(move || {
            crate::domain::artwork::get_icon(&executable_path)
        })
        .await
        .unwrap_or_else(|error| {
            log::warn!("游戏图标读取任务失败：{error}");
            None
        });
    }
    if logo.unwrap_or(false) {
        crate::domain::artwork::get_logo(&executable_path, locale.as_deref())
    } else {
        crate::domain::artwork::get_artwork(&executable_path, locale.as_deref())
    }
}

/// 游戏封面 JPEG 字节；没有时返回 None。
#[tauri::command]
pub fn cover_get(app: tauri::AppHandle, name: String) -> Option<Vec<u8>> {
    crate::domain::covers::for_title(&app, &name)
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

/// 目标由宿主固定，前端只能选择项目主页、问题列表、团队组织主页、团队哔哩哔哩或成员主页。
#[tauri::command]
pub fn project_open(
    issues: bool,
    bilibili: Option<bool>,
    member: Option<String>,
    organization: Option<bool>,
) -> Result<(), String> {
    let url = if let Some(login) = member {
        match login.as_str() {
            "kojo-joly" => "https://github.com/kojo-joly",
            "Wuchang325" => "https://github.com/Wuchang325",
            _ => return Err("PROJECT_OPEN_FAILED: unknown member".into()),
        }
    } else if organization.unwrap_or(false) {
        "https://github.com/MeetStar-Team"
    } else if bilibili.unwrap_or(false) {
        "https://b23.tv/syUbsyQ"
    } else if issues {
        "https://github.com/MeetStar-Team/MeetStar-Launcher/issues"
    } else {
        "https://github.com/MeetStar-Team/MeetStar-Launcher"
    };
    crate::domain::news::open_browser(url).map_err(|e| format!("PROJECT_OPEN_FAILED: {e}"))
}

/// 仅访问公开协议页，账户服务不可用时仍可阅读或交给系统浏览器。
#[tauri::command]
pub async fn paradox_agreement(action: String) -> Result<Option<String>, String> {
    const URL: &str = "https://legal.paradoxplaza.com/eula";
    const FAILED: &str = "AGREEMENT_READ_FAILED";
    match action.as_str() {
        "open" => crate::domain::news::open_browser(URL)
            .map(|()| None)
            .map_err(|e| format!("PROJECT_OPEN_FAILED: {e}")),
        "read" => {
            let mut response = reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(std::time::Duration::from_secs(10))
                .build()
                .map_err(|_| FAILED)?
                .get(URL)
                .send()
                .await
                .map_err(|_| FAILED)?;
            if response.status() != reqwest::StatusCode::OK {
                return Err(FAILED.into());
            }
            let mut bytes = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(|_| FAILED)? {
                if bytes.len() + chunk.len() > 512 * 1024 {
                    return Err(FAILED.into());
                }
                bytes.extend_from_slice(&chunk);
            }
            String::from_utf8(bytes)
                .map(Some)
                .map_err(|_| FAILED.into())
        }
        _ => Err("AGREEMENT_INVALID_ACTION".into()),
    }
}

#[cfg(test)]
#[test]
#[ignore = "需要访问 Paradox 官网"]
fn read_public_agreement() {
    let html = tauri::async_runtime::block_on(paradox_agreement("read".into()))
        .unwrap()
        .unwrap();
    assert!(html.contains("main-content") && html.contains("User Agreement"));
}
