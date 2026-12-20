//! 优先读取游戏安装目录的 Paradox 启动器背景，再按 App ID 查找 Steam 客户端素材。
//! 只读取约定的文件名，不接受前端指定的素材路径。

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::OnceLock;

use crate::domain::steam;

/// 单张背景图上限；实际 hero 约 200–300 KB，上限只用于挡住异常大文件。
const MAX_ARTWORK_BYTES: u64 = 8 * 1024 * 1024;

const HERO_FILE_NAME: &str = "library_hero.jpg";
const HERO_CHINESE_FILE_NAME: &str = "library_hero_schinese.jpg";
const PNG_SIGNATURE: &[u8] = b"\x89PNG\r\n\x1a\n";

/// 一张 hero 图会被反复取用（切游戏、切语言），按 AppId + 语言缓存。
/// 命中与非命中都缓存：磁盘 IO 失败下次还可能成功，但那条路径极少见，
/// 记下来也能避免反复扫库。
static CACHE: OnceLock<Mutex<HashMap<String, Option<Vec<u8>>>>> = OnceLock::new();

fn cache() -> &'static Mutex<HashMap<String, Option<Vec<u8>>>> {
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 优先返回 Paradox 启动器背景，缺失时查找对应的 Steam 库横幅。
/// 两者都缺失时返回 None，由界面回退到封面。
pub fn get_artwork(executable_path: &str, locale: Option<&str>) -> Option<Vec<u8>> {
    if executable_path.trim().is_empty() {
        return None;
    }
    if let Some(image) = load_launcher_background(Path::new(executable_path)) {
        return Some(image);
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
    bytes.starts_with(PNG_SIGNATURE).then_some(bytes)
}

fn load_launcher_background(executable_path: &Path) -> Option<Vec<u8>> {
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
    if !game_dir.join("launcher-settings.json").is_file() {
        return None;
    }
    let game_dir = game_dir.canonicalize().ok()?;
    // 较早版本使用 launcher-assets，新版资源放在 assets。
    for assets_dir in ["assets", "launcher-assets"] {
        let Ok(path) = game_dir
            .join(assets_dir)
            .join("app-background.png")
            .canonicalize()
        else {
            continue;
        };
        if !path.starts_with(&game_dir) {
            continue;
        }
        if let Some(bytes) = try_load(&path).filter(|bytes| bytes.starts_with(PNG_SIGNATURE)) {
            return Some(bytes);
        }
    }
    None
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
fn try_load(path: &Path) -> Option<Vec<u8>> {
    let Ok(metadata) = std::fs::metadata(path) else {
        return None;
    };
    if metadata.len() == 0 || metadata.len() > MAX_ARTWORK_BYTES {
        return None;
    }
    std::fs::read(path).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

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
        assert_eq!(load_launcher_background(&executable), Some(legacy_bytes));

        let modern_bytes = [PNG_SIGNATURE, b"modern"].concat();
        std::fs::write(&modern, &modern_bytes).unwrap();
        assert_eq!(
            get_artwork(executable.to_str().unwrap(), None),
            Some(modern_bytes)
        );
    }
}
