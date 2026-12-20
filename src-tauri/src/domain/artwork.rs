//! 读取 Steam 客户端 librarycache 中的库背景图与标题图。
//!
//! 背景图属于 Steam 客户端资源，不在游戏安装目录里；只按 manifest 反查 AppId 后读缓存，
//! 不接受界面传入任意文件路径。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::OnceLock;

use crate::domain::steam;

/// 单张背景图上限；实际 hero 约 200–300 KB，上限只用于挡住异常大文件。
const MAX_ARTWORK_BYTES: u64 = 8 * 1024 * 1024;

const HERO_FILE_NAME: &str = "library_hero.jpg";
const HERO_CHINESE_FILE_NAME: &str = "library_hero_schinese.jpg";

/// 一张 hero 图会被反复取用（切游戏、切语言），按 AppId + 语言缓存。
/// 命中与非命中都缓存：磁盘 IO 失败下次还可能成功，但那条路径极少见，
/// 记下来也能避免反复扫库。
static CACHE: OnceLock<Mutex<HashMap<String, Option<Vec<u8>>>>> = OnceLock::new();

fn cache() -> &'static Mutex<HashMap<String, Option<Vec<u8>>>> {
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 按可执行文件路径找到 Steam AppId，再返回对应的 hero 图。
/// 找不到 Steam 库、AppId 或图片时返回 None，由界面回退到封面。
pub fn get_artwork(executable_path: &str, locale: Option<&str>) -> Option<Vec<u8>> {
    if executable_path.trim().is_empty() {
        return None;
    }
    let app_id = steam::resolve_app_id(executable_path);
    if app_id == 0 {
        return None;
    }

    let chinese = locale
        .map(|l| l.to_lowercase().starts_with("zh"))
        .unwrap_or(false);
    let key = format!("{app_id}|{chinese}");

    if let Some(cached) = cache().lock().expect("hero 缓存锁被毒化").get(&key) {
        return cached.clone();
    }

    let image = find_hero_path(app_id, chinese).and_then(|path| try_load(&path));

    let mut cache = cache().lock().expect("hero 缓存锁被毒化");
    if cache.len() > 32 {
        cache.clear();
    }
    cache.insert(key, image.clone());
    image
}

/// 通过 Steam App ID 读取客户端缓存的 PNG 标题图；缺失时由前端显示文字标题。
pub fn get_logo(executable_path: &str) -> Option<Vec<u8>> {
    let app_id = steam::resolve_app_id(executable_path);
    if app_id == 0 {
        return None;
    }
    let bytes = find_artwork_path(app_id, &["logo.png"]).and_then(|path| try_load(&path))?;
    bytes.starts_with(b"\x89PNG\r\n\x1a\n").then_some(bytes)
}

/// 优先中文变体（界面为中文时），其次基准英文图；中文图缺失时也允许英文图兜底。
/// Steam 的 librarycache 属于客户端主目录，但保留逐库查找以兼容自定义缓存布局。
fn find_hero_path(app_id: u32, prefer_chinese: bool) -> Option<PathBuf> {
    let mut names = Vec::with_capacity(2);
    if prefer_chinese {
        names.push(HERO_CHINESE_FILE_NAME);
    }
    names.push(HERO_FILE_NAME);
    find_artwork_path(app_id, &names)
}

fn find_artwork_path(app_id: u32, names: &[&str]) -> Option<PathBuf> {
    let app_id_text = app_id.to_string();
    for library in steam::libraries() {
        let cache_dir = library
            .join("appcache")
            .join("librarycache")
            .join(&app_id_text);
        for name in names {
            let path = cache_dir.join(name);
            if path.is_file() {
                return Some(path);
            }
        }
    }

    None
}

/// 读出图片字节。超大或损坏的文件返回 None，界面回退封面。
fn try_load(path: &std::path::Path) -> Option<Vec<u8>> {
    let Ok(metadata) = std::fs::metadata(path) else {
        return None;
    };
    if metadata.len() == 0 || metadata.len() > MAX_ARTWORK_BYTES {
        return None;
    }
    std::fs::read(path).ok()
}
