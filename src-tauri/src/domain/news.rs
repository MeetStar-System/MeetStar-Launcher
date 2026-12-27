//! 按 Steam 安装清单读取官方公告。阻塞请求由命令层调度，缓存锁不跨网络请求。
//! 公告正文只用于提取 Steam 社区图片路径，原文交给 Windows 或 macOS 的默认浏览器。

use base64::Engine;
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io::Read,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};

/// 传给游戏页的公告摘要，不传递第三方正文或外部链接。
#[derive(Clone, Serialize)]
pub struct Item {
    gid: String,
    title: String,
    date: u64,
    image: Option<String>,
}

#[derive(Deserialize)]
struct Feed {
    appnews: AppNews,
}
#[derive(Deserialize)]
struct AppNews {
    appid: u32,
    newsitems: Vec<Post>,
}
#[derive(Deserialize)]
struct Post {
    gid: String,
    title: String,
    date: u64,
    feedname: String,
    #[serde(default)]
    contents: String,
}

struct Entry {
    updated: Instant,
    items: Vec<Item>,
}
static CACHE: LazyLock<Mutex<HashMap<u32, Entry>>> = LazyLock::new(Mutex::default);
const TTL: Duration = Duration::from_secs(1800);

fn read(client: &Client, url: &str, limit: u64) -> Result<Vec<u8>, String> {
    let response = client
        .get(url)
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(response.status().to_string());
    }
    let mut bytes = Vec::new();
    response
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > limit {
        return Err("Steam 响应超出上限".into());
    }
    Ok(bytes)
}

fn image_url(body: &str) -> Option<String> {
    let tail = body.split_once("{STEAM_CLAN_IMAGE}/")?.1;
    let path = tail.split(['"', ']', '\'', ' ', '?']).next()?;
    let (clan, file) = path.split_once('/')?;
    let (hash, ext) = file.rsplit_once('.')?;
    if clan.parse::<u64>().is_err()
        || hash.len() != 40
        || !hash.bytes().all(|b| b.is_ascii_hexdigit())
        || !matches!(ext, "png" | "jpg" | "jpeg")
    {
        return None;
    }
    Some(format!("https://clan.akamai.steamstatic.com/images/{path}"))
}

fn image(client: &Client, url: &str) -> Result<String, String> {
    let bytes = read(client, url, 3 * 1024 * 1024)?;
    let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "png"
    } else if bytes.starts_with(&[255, 216, 255]) {
        "jpeg"
    } else {
        return Err("图片格式无效".into());
    };
    Ok(format!(
        "data:image/{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

fn fetch(app_id: u32) -> Result<Vec<Item>, String> {
    let client = Client::builder()
        .timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let url=format!("https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid={app_id}&count=3&feeds=steam_community_announcements");
    let feed: Feed =
        serde_json::from_slice(&read(&client, &url, 512 * 1024)?).map_err(|e| e.to_string())?;
    if feed.appnews.appid != app_id {
        return Err("Steam AppID 不匹配".into());
    }
    let mut items = Vec::new();
    let mut has_image = false;
    for post in feed
        .appnews
        .newsitems
        .into_iter()
        .filter(|p| {
            p.feedname == "steam_community_announcements"
                && p.gid.parse::<u64>().is_ok()
                && !p.title.trim().is_empty()
        })
        .take(2)
    {
        let mut banner = None;
        if !has_image {
            if let Some(url) = image_url(&post.contents) {
                match image(&client, &url) {
                    Ok(value) => {
                        banner = Some(value);
                        has_image = true;
                    }
                    Err(e) => crate::logging::warn("news", &e),
                }
            }
        }
        items.push(Item {
            gid: post.gid,
            title: post.title,
            date: post.date,
            image: banner,
        });
    }
    Ok(items)
}

/// 未匹配到 Steam 安装时返回空列表。刷新失败时优先返回旧缓存，无缓存时上报错误。
pub fn load(executable_path: &str) -> Result<Vec<Item>, String> {
    let app_id = super::steam::resolve_app_id(executable_path);
    if app_id == 0 {
        return Ok(vec![]);
    }
    cached(app_id, fetch)
}

fn cached(
    app_id: u32,
    request: impl FnOnce(u32) -> Result<Vec<Item>, String>,
) -> Result<Vec<Item>, String> {
    let cache = || CACHE.lock().map_err(|e| e.to_string());
    if let Some(entry) = cache()?.get(&app_id).filter(|e| e.updated.elapsed() < TTL) {
        return Ok(entry.items.clone());
    }
    match request(app_id) {
        Ok(items) => {
            let mut entries = cache()?;
            if entries.len() >= 12 && !entries.contains_key(&app_id) {
                if let Some(id) = entries
                    .iter()
                    .min_by_key(|(_, e)| e.updated)
                    .map(|(&id, _)| id)
                {
                    entries.remove(&id);
                }
            }
            entries.insert(
                app_id,
                Entry {
                    updated: Instant::now(),
                    items: items.clone(),
                },
            );
            Ok(items)
        }
        Err(e) => {
            crate::logging::warn("news", &e);
            cache()?
                .get(&app_id)
                .map(|entry| entry.items.clone())
                .ok_or(e)
        }
    }
}

/// 资讯编号与社区公告编号不同，由 Steam 的 externalpost 路由转换。缓存失效或系统拒绝时返回错误。
pub fn open(gid: &str) -> Result<(), String> {
    let id = gid.parse::<u64>().map_err(|e| e.to_string())?;
    if !CACHE
        .lock()
        .map_err(|e| e.to_string())?
        .values()
        .any(|entry| entry.items.iter().any(|item| item.gid == gid))
    {
        return Err("公告已过期".into());
    }
    let url = format!(
        "https://store.steampowered.com/news/externalpost/steam_community_announcements/{id}"
    );
    open_browser(&url)
}

/// 仅接受宿主构造的固定站点链接，系统浏览器启动失败时返回错误。
pub(crate) fn open_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let mut command = std::process::Command::new("explorer.exe");
    #[cfg(target_os = "macos")]
    let mut command = std::process::Command::new("open");
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut command = std::process::Command::new("xdg-open");
    command
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrict_clan_images() {
        let path = "9948323/c3e801373546e31651e6d092248cb39681940e3d.png";
        assert_eq!(
            image_url(&format!(r#"[img src="{{STEAM_CLAN_IMAGE}}/{path}"]"#)),
            Some(format!("https://clan.akamai.steamstatic.com/images/{path}"))
        );
        for body in [
            "",
            "{STEAM_CLAN_IMAGE}/1/../../a.png",
            "https://example.com/a.jpg",
        ] {
            assert!(image_url(body).is_none())
        }
    }
    #[test]
    fn unknown_game_and_announcement() {
        assert!(load("").unwrap().is_empty());
        assert!(open("https://example.com").is_err());
        assert!(open("1").is_err());
    }
    #[test]
    fn cached_news_isolated_and_available_offline() {
        let id = u32::MAX;
        cached(id, |_| {
            Ok(vec![Item {
                gid: "42".into(),
                title: "test".into(),
                date: 1,
                image: None,
            }])
        })
        .unwrap();
        assert_eq!(cached(id, |_| panic!()).unwrap()[0].gid, "42");
        assert!(cached(id - 1, |_| Err("offline".into())).is_err());
        CACHE.lock().unwrap().get_mut(&id).unwrap().updated -= TTL;
        assert_eq!(cached(id, |_| Err("timeout".into())).unwrap()[0].gid, "42");
        CACHE.lock().unwrap().remove(&id);
    }

    #[test]
    #[ignore = "访问 Steam 公共接口"]
    fn live_news() {
        let items = fetch(394360).unwrap();
        assert!(!items.is_empty());
        assert!(items.len() <= 2);
    }
}
