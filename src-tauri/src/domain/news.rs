//! 按 Steam 安装清单读取官方公告。阻塞请求由命令层调度，缓存锁不跨网络请求。
//! 公告正文只用于提取 Steam 社区图片路径，原文交给 Windows 或 macOS 的默认浏览器。

use base64::Engine;
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io::Read,
    path::Path,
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
    #[serde(skip)]
    store_app_id: Option<u32>,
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
static CACHE: LazyLock<Mutex<HashMap<(u32, bool), Entry>>> = LazyLock::new(Mutex::default);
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

fn fetch_legacy(client: &Client, app_id: u32) -> Result<Vec<Item>, String> {
    let url=format!("https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid={app_id}&count=3&feeds=steam_community_announcements");
    let feed: Feed =
        serde_json::from_slice(&read(client, &url, 512 * 1024)?).map_err(|e| e.to_string())?;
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
                match image(client, &url) {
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
            store_app_id: None,
        });
    }
    Ok(items)
}

#[derive(Deserialize)]
struct StoreFeed {
    success: u32,
    events: Vec<StoreEvent>,
}

#[derive(Deserialize)]
struct StoreEvent {
    appid: u32,
    gid: String,
    announcement_body: Option<Announcement>,
}

#[derive(Deserialize)]
struct Announcement {
    headline: String,
    posttime: u64,
    #[serde(default)]
    body: String,
}

fn is_chinese(locale: Option<&str>) -> bool {
    locale == Some("zh-CN")
}

fn store_language(chinese: bool) -> &'static str {
    if chinese {
        "schinese"
    } else {
        "english"
    }
}

fn fetch_store(client: &Client, app_id: u32, chinese: bool) -> Result<Vec<Item>, String> {
    let language = store_language(chinese);
    let languages = if chinese { "6,0" } else { "0" };
    let url = format!("https://store.steampowered.com/events/ajaxgetadjacentpartnerevents/?appid={app_id}&count_before=0&count_after=6&lang_list={languages}&l={language}");
    let feed: StoreFeed =
        serde_json::from_slice(&read(client, &url, 512 * 1024)?).map_err(|e| e.to_string())?;
    if feed.success != 1 {
        return Err("Steam 商店资讯查询失败".into());
    }
    let mut posts: Vec<_> = feed
        .events
        .into_iter()
        .filter(|event| event.appid == app_id && event.gid.parse::<u64>().is_ok())
        .filter_map(|event| event.announcement_body.map(|body| (event.gid, body)))
        .filter(|(_, body)| !body.headline.trim().is_empty())
        .collect();
    posts.sort_by_key(|(_, body)| std::cmp::Reverse(body.posttime));
    Ok(posts
        .into_iter()
        .take(2)
        .scan(false, |has_image, (gid, post)| {
            let banner = if *has_image {
                None
            } else {
                image_url(&post.body).and_then(|url| match image(client, &url) {
                    Ok(value) => Some(value),
                    Err(error) => {
                        crate::logging::warn("news", &error);
                        None
                    }
                })
            };
            *has_image |= banner.is_some();
            Some(Item {
                gid,
                title: post.headline,
                date: post.posttime,
                image: banner,
                store_app_id: Some(app_id),
            })
        })
        .collect())
}

fn news_client() -> Result<Client, String> {
    Client::builder()
        .timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())
}

// 磁盘只存摘要，原文地址仍由宿主根据数字 ID 和来源拼接。
#[derive(Serialize, Deserialize)]
struct Summary {
    gid: String,
    title: String,
    date: u64,
    store: bool,
}

fn read_summaries(file: &Path, app_id: u32) -> Result<Vec<Item>, String> {
    let input = std::fs::File::open(file).map_err(|e| e.to_string())?;
    let summaries: Vec<Summary> =
        serde_json::from_reader(input.take(1024 * 1024)).map_err(|e| e.to_string())?;
    if summaries.is_empty()
        || summaries.len() > 2
        || summaries
            .iter()
            .any(|s| s.gid.parse::<u64>().is_err() || s.title.trim().is_empty())
    {
        return Err("公告缓存格式错误".into());
    }
    Ok(summaries
        .into_iter()
        .map(|s| Item {
            gid: s.gid,
            title: s.title,
            date: s.date,
            image: None,
            store_app_id: s.store.then_some(app_id),
        })
        .collect())
}

fn refresh(
    key: (u32, bool),
    cache_dir: Option<&Path>,
    request: impl FnOnce() -> Result<Vec<Item>, String>,
) -> Result<Vec<Item>, String> {
    let (app_id, chinese) = key;
    let Some(dir) = cache_dir else {
        return request();
    };
    let file = dir
        .join("news")
        .join(format!("{app_id}-{}.json", store_language(chinese)));
    match request() {
        Ok(items) => {
            let summaries: Vec<_> = items
                .iter()
                .map(|item| Summary {
                    gid: item.gid.clone(),
                    title: item.title.clone(),
                    date: item.date,
                    store: item.store_app_id.is_some(),
                })
                .collect();
            let saved = if summaries.is_empty() {
                match std::fs::remove_file(&file) {
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                    result => result,
                }
            } else {
                serde_json::to_vec(&summaries)
                    .map_err(std::io::Error::other)
                    .and_then(|bytes| super::mods::atomic_write(&file, &bytes))
            };
            if let Err(e) = saved {
                crate::logging::warn("news", &format!("写入公告缓存失败：{e}"));
            }
            Ok(items)
        }
        Err(error) => {
            // 已加载的公告还带有配图，交给外层缓存优先复用。
            if CACHE
                .lock()
                .map_err(|e| e.to_string())?
                .get(&key)
                .is_some_and(|entry| !entry.items.is_empty())
                || !file.exists()
            {
                return Err(error);
            }
            match read_summaries(&file, app_id) {
                Ok(items) => {
                    crate::logging::warn("news", &format!("使用本地公告：{error}"));
                    Ok(items)
                }
                Err(e) => {
                    crate::logging::warn("news", &format!("读取公告缓存失败：{e}"));
                    Err(error)
                }
            }
        }
    }
}

/// 未匹配 Steam 安装时返回空列表。两个来源均失败且没有可用缓存时由页面提示重试。
pub fn load(
    executable_path: &str,
    locale: Option<&str>,
    cache_dir: Option<&Path>,
) -> Result<Vec<Item>, String> {
    let app_id = super::steam::resolve_app_id(executable_path);
    if app_id == 0 {
        return Ok(vec![]);
    }
    let chinese = is_chinese(locale);
    let key = (app_id, chinese);
    cached(key, || {
        refresh(key, cache_dir, || {
            let client = news_client()?;
            fetch_store(&client, app_id, chinese).or_else(|error| {
                crate::logging::warn("news", &error);
                fetch_legacy(&client, app_id)
            })
        })
    })
}

fn cached(
    key: (u32, bool),
    request: impl FnOnce() -> Result<Vec<Item>, String>,
) -> Result<Vec<Item>, String> {
    let cache = || CACHE.lock().map_err(|e| e.to_string());
    if let Some(entry) = cache()?.get(&key).filter(|e| e.updated.elapsed() < TTL) {
        return Ok(entry.items.clone());
    }
    match request() {
        Ok(items) => {
            let mut entries = cache()?;
            if entries.len() >= 12 && !entries.contains_key(&key) {
                if let Some(id) = entries
                    .iter()
                    .min_by_key(|(_, e)| e.updated)
                    .map(|(&id, _)| id)
                {
                    entries.remove(&id);
                }
            }
            entries.insert(
                key,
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
                .get(&key)
                .filter(|entry| !entry.items.is_empty())
                .map(|entry| entry.items.clone())
                .ok_or(e)
        }
    }
}

/// 仅打开对应语言缓存中的公告。缓存失效或系统浏览器启动失败时返回错误。
pub fn open(gid: &str, locale: Option<&str>) -> Result<(), String> {
    open_browser(&article_url(gid, locale)?)
}

fn article_url(gid: &str, locale: Option<&str>) -> Result<String, String> {
    let id = gid.parse::<u64>().map_err(|e| e.to_string())?;
    let chinese = is_chinese(locale);
    let store_app_id = CACHE
        .lock()
        .map_err(|e| e.to_string())?
        .iter()
        .filter(|((_, language), _)| *language == chinese)
        .find_map(|(_, entry)| entry.items.iter().find(|item| item.gid == gid))
        .map(|item| item.store_app_id)
        .ok_or("公告已过期")?;
    let language = store_language(chinese);
    let url = match store_app_id {
        Some(app_id) => format!("https://store.steampowered.com/news/app/{app_id}/view/{id}?l={language}"),
        None => format!("https://store.steampowered.com/news/externalpost/steam_community_announcements/{id}?l={language}"),
    };
    Ok(url)
}

/// 仅接受宿主构造的固定站点链接，系统浏览器启动失败时返回错误。
pub(crate) fn open_browser(url: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        let wide: Vec<u16> = url.encode_utf16().chain(Some(0)).collect();
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                std::ptr::null(),
                wide.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
            )
        };
        if result as isize <= 32 {
            return Err(format!("系统打开链接失败 ({})", result as isize));
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        #[cfg(target_os = "macos")]
        let mut command = std::process::Command::new("open");
        #[cfg(not(target_os = "macos"))]
        let mut command = std::process::Command::new("xdg-open");
        command
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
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
        assert!(load("", None, None).unwrap().is_empty());
        assert!(open("https://example.com", None).is_err());
        assert!(open("1", None).is_err());
    }
    #[test]
    fn article_links_use_cached_source_and_language() {
        let key = (281990, true);
        let item = |gid: &str, store_app_id| Item {
            gid: gid.into(),
            title: String::new(),
            date: 0,
            image: None,
            store_app_id,
        };
        cached(key, || Ok(vec![item("81", Some(key.0)), item("82", None)])).unwrap();
        assert_eq!(
            article_url("81", Some("zh-CN")).unwrap(),
            "https://store.steampowered.com/news/app/281990/view/81?l=schinese"
        );
        assert_eq!(
            article_url("82", Some("zh-CN")).unwrap(),
            "https://store.steampowered.com/news/externalpost/steam_community_announcements/82?l=schinese"
        );
        assert!(article_url("81", Some("en-US")).is_err());
        CACHE.lock().unwrap().remove(&key);
    }

    #[test]
    fn disk_cache_restores_links_and_respects_empty_results() {
        let dir = tempfile::tempdir().unwrap();
        let key = (424242, true);
        let path = Some(dir.path());
        let offline = || Err("offline".to_string());
        refresh(key, path, || {
            Ok(vec![Item {
                gid: "934".into(),
                title: "公告".into(),
                date: 1,
                image: Some("image".into()),
                store_app_id: Some(key.0),
            }])
        })
        .unwrap();
        assert!(refresh((key.0, false), path, offline).is_err());
        let restored = cached(key, || refresh(key, path, offline)).unwrap();
        assert_eq!(restored[0].title, "公告");
        assert!(restored[0].image.is_none());
        assert!(article_url("934", Some("zh-CN"))
            .unwrap()
            .contains("/424242/view/934"));
        CACHE.lock().unwrap().remove(&key);
        refresh(key, path, || Ok(vec![])).unwrap();
        assert!(refresh(key, path, offline).is_err());
    }

    #[test]
    fn cached_news_isolated_and_available_offline() {
        let id = u32::MAX;
        cached((id, false), || {
            Ok(vec![Item {
                gid: "42".into(),
                title: "test".into(),
                date: 1,
                image: None,
                store_app_id: None,
            }])
        })
        .unwrap();
        assert_eq!(cached((id, false), || panic!()).unwrap()[0].gid, "42");
        assert!(cached((id, true), || Err("offline".into())).is_err());
        CACHE.lock().unwrap().get_mut(&(id, false)).unwrap().updated -= TTL;
        assert_eq!(
            cached((id, false), || Err("timeout".into())).unwrap()[0].gid,
            "42"
        );
        CACHE.lock().unwrap().remove(&(id, false));
    }

    #[test]
    #[ignore = "访问 Steam 公共接口"]
    fn live_news() {
        let items = fetch_store(&news_client().unwrap(), 281990, true).unwrap();
        assert!(!items.is_empty());
        assert!(items.len() <= 2);
    }
}
