//! 优先读取游戏安装目录的 Paradox 启动器背景，再按 App ID 查找 Steam 客户端素材。
//! 游戏小图标只读取 Steam 缓存，缺图时由前端沿用原封面。
//! 优先读取游戏主题声明的素材，解析后的路径必须位于游戏安装目录内。

use std::collections::VecDeque;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use crate::domain::steam;

/// 单张背景图上限；实际 hero 约 200–300 KB，上限只用于挡住异常大文件。
const MAX_ARTWORK_BYTES: u64 = 8 * 1024 * 1024;
const MAX_THEME_CONFIG_BYTES: u64 = 256 * 1024;

const HERO_FILE_NAME: &str = "library_hero.jpg";
const HERO_CHINESE_FILE_NAME: &str = "library_hero_schinese.jpg";
const PNG_SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";

const CACHE_BYTES: usize = 32 * 1024 * 1024;
const CACHE_ENTRIES: usize = 32;
const MISS_TTL: Duration = Duration::from_secs(60);
static CACHE: LazyLock<Mutex<ArtworkCache>> = LazyLock::new(Default::default);

struct Entry {
    key: (u32, bool),
    image: Option<Vec<u8>>,
    loaded: Instant,
}

#[derive(Default)]
struct ArtworkCache {
    entries: VecDeque<Entry>,
}

impl ArtworkCache {
    // 外层 None 表示需要重新读盘，内层 None 表示 Steam 仍在补图等待期。
    fn lookup(&mut self, key: (u32, bool), now: Instant) -> Option<Option<Vec<u8>>> {
        let index = self.entries.iter().position(|entry| entry.key == key)?;
        let entry = self.entries.remove(index)?;
        if entry.image.is_none() && now.saturating_duration_since(entry.loaded) >= MISS_TTL {
            return None;
        }
        self.entries.push_back(entry);
        self.entries.back().map(|entry| entry.image.clone())
    }

    fn trim(&mut self, budget: usize, limit: usize) {
        let mut bytes = self
            .entries
            .iter()
            .filter_map(|entry| entry.image.as_ref())
            .map(Vec::capacity)
            .sum::<usize>();
        while self.entries.len() > limit || bytes > budget {
            let Some(old) = self.entries.pop_front() else {
                break;
            };
            bytes -= old.image.map_or(0, |v| v.capacity());
        }
    }

    fn store(&mut self, key: (u32, bool), image: Option<&[u8]>, now: Instant) {
        // 并发补图成功时，较晚返回的缺图结果不能覆盖已有图片。
        if image.is_none()
            && self
                .entries
                .iter()
                .any(|entry| entry.key == key && entry.image.is_some())
        {
            return;
        }
        self.entries.retain(|entry| {
            entry.key != key
                && (entry.image.is_some() || now.saturating_duration_since(entry.loaded) < MISS_TTL)
        });
        let bytes = image.map_or(0, <[u8]>::len);
        if bytes > CACHE_BYTES {
            return;
        }
        self.trim(CACHE_BYTES - bytes, CACHE_ENTRIES - 1);
        self.entries.push_back(Entry {
            key,
            image: image.map(<[u8]>::to_vec),
            loaded: now,
        });
    }
}

/// Windows 切到后台时保留最近使用的横幅，避免在窗口线程等待正在读取的图片。
#[cfg(windows)]
pub(crate) fn trim_background() {
    if let Ok(mut cache) = CACHE.try_lock() {
        cache.trim(MAX_ARTWORK_BYTES as usize, CACHE_ENTRIES);
    }
}

/// 优先返回 Paradox 启动器背景，缺失时查找对应的 Steam 库横幅。
/// 两者都缺失时返回 None，由界面回退到封面。
///
/// Steam 未命中结果只做短时效缓存：客户端会按需补下素材，
/// 长期记住 None 会让「过一会儿就有了」变成永久缺图。
pub fn get_artwork(executable_path: &str, locale: Option<&str>) -> Option<Vec<u8>> {
    if executable_path.trim().is_empty() {
        return None;
    }
    if let Some(image) = load_launcher_png(Path::new(executable_path), "app-background.png") {
        return Some(image);
    }
    let app_id = steam::resolve_app_id(executable_path);
    if app_id == 0 {
        return None;
    }

    let chinese = locale
        .map(|l| l.to_lowercase().starts_with("zh"))
        .unwrap_or(false);
    let key = (app_id, chinese);
    if let Some(image) = CACHE
        .lock()
        .expect("横幅缓存锁被毒化")
        .lookup(key, Instant::now())
    {
        return image;
    }
    let image = find_hero_path(app_id, chinese).and_then(|path| try_load(&path));
    CACHE
        .lock()
        .expect("横幅缓存锁被毒化")
        .store(key, image.as_deref(), Instant::now());
    image
}

/// 从已安装游戏的 Steam 缓存读取小图标。找不到清单或图标时返回 None，界面回退到封面。
pub fn get_icon(executable_path: &str) -> Option<Vec<u8>> {
    if !Path::new(executable_path).is_absolute() {
        return None;
    }
    let app_id = steam::resolve_app_id(executable_path);
    if app_id == 0 {
        return None;
    }
    steam::libraries().into_iter().find_map(|library| {
        let cache_dir = library.join("appcache").join("librarycache");
        load_cached_icon(&cache_dir, app_id)
    })
}

fn load_cached_icon(cache_dir: &Path, app_id: u32) -> Option<Vec<u8>> {
    let cache_dir = cache_dir.canonicalize().ok()?;
    let app_dir = cache_dir.join(app_id.to_string());
    if !app_dir.symlink_metadata().ok()?.is_dir() {
        return None;
    }
    // 同目录的横幅和封面使用固定文件名，列表图标使用 40 位十六进制文件名。
    std::fs::read_dir(&app_dir)
        .ok()?
        .flatten()
        .find_map(|entry| {
            let icon_path = entry.path();
            let stem = icon_path.file_stem()?.to_str()?;
            if stem.len() != 40
                || !stem.bytes().all(|b| b.is_ascii_hexdigit())
                || icon_path.extension()?.to_str()? != "jpg"
                || !entry.file_type().ok()?.is_file()
            {
                return None;
            }
            let bytes = read_limited(&file_inside(&app_dir, &icon_path)?, 64 * 1024)?;
            bytes.starts_with(b"\xff\xd8\xff").then_some(bytes)
        })
}

/// 中文界面优先读取 Steam 中文标题图，其次读取 Steam 默认图和官方启动器素材。
/// 所有来源缺失时由前端显示文字标题。
pub fn get_logo(executable_path: &str, locale: Option<&str>) -> Option<Vec<u8>> {
    let app_id = steam::resolve_app_id(executable_path);
    if app_id != 0 {
        let names: &[&str] = if locale.is_some_and(|locale| locale.to_lowercase().starts_with("zh"))
        {
            &["logo_schinese.png", "logo.png"]
        } else {
            &["logo.png"]
        };
        for name in names {
            if let Some(bytes) = find_artwork_path(app_id, &[*name])
                .and_then(|path| try_load(&path))
                .filter(|bytes| bytes.starts_with(PNG_SIGNATURE))
            {
                return Some(bytes);
            }
        }
    }
    load_launcher_png(Path::new(executable_path), "game-logo.png")
}

fn load_launcher_png(executable_path: &Path, file_name: &str) -> Option<Vec<u8>> {
    if !executable_path.is_absolute() || !executable_path.is_file() {
        return None;
    }
    let executable_dir = executable_path.parent()?;
    let game_dir = if executable_dir
        .file_name()
        .is_some_and(|name| name == "binaries")
    {
        executable_dir.parent()?
    } else {
        executable_dir
    };
    let game_dir = game_dir.canonicalize().ok()?;
    let settings_path = file_inside(&game_dir, &game_dir.join("launcher-settings.json"))?;
    if let Some(bytes) = load_theme_png(&game_dir, &settings_path, file_name) {
        return Some(bytes);
    }
    // 官方启动器的资产目录历经三版命名：launcher-assets（旧）、assets（中期）、
    // LauncherAssets（现行，camelCase）。macOS 卷区分大小写，三种都要列出。
    for assets_dir in ["LauncherAssets", "assets", "launcher-assets"] {
        let asset_path = game_dir.join(assets_dir).join(file_name);
        if let Some(bytes) = read_game_png(&game_dir, &asset_path) {
            return Some(bytes);
        }
    }
    None
}

fn load_theme_png(game_dir: &Path, settings_path: &Path, file_name: &str) -> Option<Vec<u8>> {
    let field = match file_name {
        "app-background.png" => "/background/backgroundImage",
        "game-logo.png" => "/logo/imagePath",
        _ => return None,
    };
    let settings = read_theme_json(settings_path)?;
    let theme_path = file_inside(
        game_dir,
        &game_dir.join(settings.get("themeFile")?.as_str()?),
    )?;
    let theme = read_theme_json(&theme_path)?;
    let asset_path = theme_path.parent()?.join(theme.pointer(field)?.as_str()?);
    read_game_png(game_dir, &asset_path)
}

fn read_theme_json(path: &Path) -> Option<serde_json::Value> {
    serde_json::from_slice(&read_limited(path, MAX_THEME_CONFIG_BYTES)?).ok()
}

fn file_inside(game_dir: &Path, path: &Path) -> Option<PathBuf> {
    let path = path.canonicalize().ok()?;
    (path.starts_with(game_dir) && path.is_file()).then_some(path)
}

fn read_game_png(game_dir: &Path, path: &Path) -> Option<Vec<u8>> {
    try_load(&file_inside(game_dir, path)?).filter(|bytes| bytes.starts_with(PNG_SIGNATURE))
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

/// 按语言与文件名查找 Steam 库缓存素材，路径规则集中在这里。
/// 两种布局都要兼容：旧版素材平铺在 `<appid>/` 顶层；新版把同名素材移进
/// `<appid>/<40位hash>/` 子目录（assetcache.vdf 记录 hash 映射，是二进制格式不解析，
/// 改为遍历一层子目录按文件名匹配）。子目录数量少（个位数），逐个探测开销可忽略。
fn find_artwork_path(app_id: u32, names: &[&str]) -> Option<PathBuf> {
    let app_id_text = app_id.to_string();
    for library in steam::libraries() {
        let cache_dir = library
            .join("appcache")
            .join("librarycache")
            .join(&app_id_text);
        if let Some(found) = find_artwork_in_cache_dir(&cache_dir, names) {
            return Some(found);
        }
    }

    None
}

/// 在单个 AppId 缓存目录里按文件名查找：先探顶层（旧布局），再逐个 hash 子目录（新布局）。
fn find_artwork_in_cache_dir(cache_dir: &Path, names: &[&str]) -> Option<PathBuf> {
    for name in names {
        let path = cache_dir.join(name);
        if path.is_file() {
            return Some(path);
        }
    }
    let entries = std::fs::read_dir(cache_dir).ok()?;
    for entry in entries.flatten() {
        if !entry.file_type().is_ok_and(|file_type| file_type.is_dir()) {
            continue;
        }
        for name in names {
            let path = entry.path().join(name);
            if path.is_file() {
                return Some(path);
            }
        }
    }
    None
}

/// 读出图片字节。超大或损坏的文件返回 None，界面回退封面。
fn try_load(path: &Path) -> Option<Vec<u8>> {
    read_limited(path, MAX_ARTWORK_BYTES)
}

fn read_limited(path: &Path, limit: u64) -> Option<Vec<u8>> {
    let metadata = path.metadata().ok()?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > limit {
        return None;
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (!bytes.is_empty() && bytes.len() as u64 <= limit).then_some(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steam_icon_ignores_other_artwork_and_invalid_files() {
        let cache = tempfile::tempdir().unwrap();
        let app_dir = cache.path().join("480");
        std::fs::create_dir(&app_dir).unwrap();
        let jpeg = b"\xff\xd8\xff\xe0";
        std::fs::write(app_dir.join("library_header.jpg"), jpeg).unwrap();
        let icon_path = app_dir.join(format!("{}.jpg", "a".repeat(40)));
        std::fs::write(&icon_path, b"broken").unwrap();
        assert!(load_cached_icon(cache.path(), 480).is_none());
        std::fs::write(&icon_path, vec![0xff; 65537]).unwrap();
        assert!(load_cached_icon(cache.path(), 480).is_none());
        std::fs::write(&icon_path, jpeg).unwrap();
        assert_eq!(
            load_cached_icon(cache.path(), 480).as_deref(),
            Some(&jpeg[..])
        );
        assert!(load_cached_icon(cache.path(), 481).is_none());
    }

    #[test]
    fn configured_theme_uses_assets_relative_to_theme_file() {
        let install = tempfile::tempdir().unwrap();
        let game_dir = install.path();
        let executable = game_dir.join("game.exe");
        let theme_dir = game_dir.join("custom-theme");
        std::fs::create_dir_all(theme_dir.join("images")).unwrap();
        std::fs::write(&executable, []).unwrap();
        std::fs::write(
            game_dir.join("launcher-settings.json"),
            br#"{"themeFile":"./custom-theme/theme.json"}"#,
        )
        .unwrap();
        std::fs::write(
            theme_dir.join("theme.json"),
            br#"{"background":{"backgroundImage":"images/banner.png"},"logo":{"imagePath":"images/title.png"}}"#,
        )
        .unwrap();
        let banner = [PNG_SIGNATURE, b"banner"].concat();
        let title = [PNG_SIGNATURE, b"title"].concat();
        std::fs::write(theme_dir.join("images/banner.png"), &banner).unwrap();
        std::fs::write(theme_dir.join("images/title.png"), &title).unwrap();
        let fallback_dir = game_dir.join("LauncherAssets");
        std::fs::create_dir(&fallback_dir).unwrap();
        std::fs::write(
            fallback_dir.join("app-background.png"),
            [PNG_SIGNATURE, b"fallback"].concat(),
        )
        .unwrap();
        assert_eq!(
            load_launcher_png(&executable, "app-background.png"),
            Some(banner)
        );
        assert_eq!(load_launcher_png(&executable, "game-logo.png"), Some(title));
    }

    #[test]
    fn configured_asset_outside_installation_uses_fallback() {
        let install = tempfile::tempdir().unwrap();
        let game_dir = install.path().join("game");
        let executable = game_dir.join("game.exe");
        let assets_dir = game_dir.join("LauncherAssets");
        std::fs::create_dir_all(&assets_dir).unwrap();
        std::fs::write(&executable, []).unwrap();
        std::fs::write(
            game_dir.join("launcher-settings.json"),
            br#"{"themeFile":"theme.json"}"#,
        )
        .unwrap();
        std::fs::write(
            game_dir.join("theme.json"),
            br#"{"background":{"backgroundImage":"../outside.png"}}"#,
        )
        .unwrap();
        std::fs::write(
            install.path().join("outside.png"),
            [PNG_SIGNATURE, b"outside"].concat(),
        )
        .unwrap();
        let fallback = [PNG_SIGNATURE, b"fallback"].concat();
        std::fs::write(assets_dir.join("app-background.png"), &fallback).unwrap();
        assert_eq!(
            load_launcher_png(&executable, "app-background.png"),
            Some(fallback)
        );
    }

    #[test]
    fn hero_is_found_inside_hash_subdirectory() {
        let install = tempfile::tempdir().unwrap();
        let root = install.path();
        let cache = root
            .join("appcache")
            .join("librarycache")
            .join("480")
            .join("5925343a8312ea07f234d48170963aafae4158bf");
        std::fs::create_dir_all(&cache).unwrap();
        std::fs::write(cache.join("library_hero.jpg"), b"jpeg").unwrap();

        // 新布局：素材在 hash 子目录里
        let app_dir = cache.parent().unwrap();
        assert_eq!(
            find_artwork_in_cache_dir(app_dir, &[HERO_FILE_NAME]),
            Some(cache.join("library_hero.jpg"))
        );

        // 旧布局：素材平铺在顶层时优先命中
        std::fs::write(app_dir.join("library_hero.jpg"), b"top").unwrap();
        assert_eq!(
            find_artwork_in_cache_dir(app_dir, &[HERO_FILE_NAME]),
            Some(app_dir.join("library_hero.jpg"))
        );

        // 缺失目录与空目录都返回 None
        assert_eq!(
            find_artwork_in_cache_dir(&root.join("nope"), &[HERO_FILE_NAME]),
            None
        );
        let empty = root.join("empty-cache");
        std::fs::create_dir(&empty).unwrap();
        assert_eq!(find_artwork_in_cache_dir(&empty, &[HERO_FILE_NAME]), None);
    }

    #[test]
    fn expired_miss_cache_is_rescanned() {
        let now = Instant::now();
        let mut cache = ArtworkCache::default();
        let key = (1, false);
        cache.store(key, None, now);
        assert_eq!(cache.lookup(key, now + Duration::from_secs(59)), Some(None));
        assert_eq!(cache.lookup(key, now + MISS_TTL), None);
        cache.store(key, Some(b"hero"), now);
        cache.store(key, None, now);
        assert_eq!(
            cache.lookup(key, now + MISS_TTL),
            Some(Some(b"hero".to_vec()))
        );
    }

    #[test]
    fn cache_evicts_cold_images_and_bounds_missing_keys() {
        let now = Instant::now();
        let mut cache = ArtworkCache::default();
        let image = vec![0; MAX_ARTWORK_BYTES as usize];
        for id in 0..4 {
            cache.store((id, false), Some(&image), now);
        }
        assert!(cache.lookup((0, false), now).is_some());
        cache.store((4, false), Some(&image), now);
        assert_eq!(
            cache.entries.iter().map(|e| e.key.0).collect::<Vec<_>>(),
            [2, 3, 0, 4]
        );
        cache.trim(MAX_ARTWORK_BYTES as usize, CACHE_ENTRIES);
        assert_eq!(cache.entries.len(), 1);
        assert_eq!(cache.entries[0].key, (4, false));
        for id in 5..100 {
            cache.store((id, false), None, now);
        }
        assert_eq!(cache.entries.len(), CACHE_ENTRIES);
    }

    #[test]
    fn launcher_logo_is_available_without_steam_mapping() {
        let install = tempfile::tempdir().unwrap();
        let root = install.path();
        let executable = root.join("game.exe");
        let assets = root.join("assets");
        std::fs::create_dir(&assets).unwrap();
        std::fs::write(&executable, []).unwrap();
        std::fs::write(root.join("launcher-settings.json"), b"{}").unwrap();
        let logo = [PNG_SIGNATURE, b"logo"].concat();
        std::fs::write(assets.join("game-logo.png"), &logo).unwrap();
        assert_eq!(
            get_logo(executable.to_str().unwrap(), Some("zh-CN")),
            Some(logo)
        );
    }

    #[test]
    fn launcher_background_prefers_assets_then_legacy_directory() {
        let install = tempfile::tempdir().unwrap();
        let root = install.path();
        let executable = root.join("binaries").join("game.exe");
        std::fs::create_dir(executable.parent().unwrap()).unwrap();
        std::fs::write(&executable, []).unwrap();
        std::fs::write(root.join("launcher-settings.json"), b"{}").unwrap();
        let modern = root.join("assets").join("app-background.png");
        let legacy = root.join("launcher-assets").join("app-background.png");
        for path in [&modern, &legacy] {
            std::fs::create_dir(path.parent().unwrap()).unwrap();
        }
        let legacy_bytes = [PNG_SIGNATURE, b"legacy"].concat();
        std::fs::write(&legacy, &legacy_bytes).unwrap();
        std::fs::write(&modern, b"invalid").unwrap();
        assert_eq!(
            load_launcher_png(&executable, "app-background.png"),
            Some(legacy_bytes)
        );

        let modern_bytes = [PNG_SIGNATURE, b"modern"].concat();
        std::fs::write(&modern, &modern_bytes).unwrap();
        assert_eq!(
            get_artwork(executable.to_str().unwrap(), None),
            Some(modern_bytes)
        );
    }
}

/// 清空内存副本，保留磁盘原件。
pub(crate) fn reset_cache() {
    *CACHE.lock().unwrap_or_else(|e| e.into_inner()) = Default::default();
}
