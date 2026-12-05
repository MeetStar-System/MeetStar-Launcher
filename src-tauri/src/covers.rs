//! 游戏封面。图片在构建期打进二进制（`Assets/covers/*.jpg`，rust-embed 压缩嵌入），
//! 文件名是标题的 slug。
//!
//! slug 规则与 `scripts/prepare-covers.ps1` 一致（小写、非字母数字折成 -、去首尾 -），
//! 否则匹配不上；没有封面的游戏回退到首字母徽标，调用方拿到 None 自己处理。

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::OnceLock;

use rust_embed::RustEmbed;

#[derive(RustEmbed)]
#[folder = "covers"]
struct Covers;

/// 已读出的封面。条目数就是封面数（81 张，合计约 1.4 MB），全留在内存里没有代价。
static CACHE: OnceLock<Mutex<HashMap<String, Option<Vec<u8>>>>> = OnceLock::new();

fn cache() -> &'static Mutex<HashMap<String, Option<Vec<u8>>>> {
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 封面图字节；目录里没有这张图时返回 None。
pub fn for_title(title: &str) -> Option<Vec<u8>> {
    if title.trim().is_empty() {
        return None;
    }

    let first = slug(title);
    let hit = load(&first);
    if hit.is_some() {
        return hit;
    }

    // Steam 的显示名常带版本后缀（"Hearts of Iron IV: Cadet Edition"），再按主标题试一次
    match title.split_once(':') {
        Some((main, _)) if !main.is_empty() => {
            let main_slug = slug(main);
            load(&main_slug)
        }
        _ => None,
    }
}

fn load(slug: &str) -> Option<Vec<u8>> {
    if slug.is_empty() {
        return None;
    }

    let mut cache = cache().lock().expect("封面缓存锁被毒化");
    if let Some(cached) = cache.get(slug) {
        return cached.clone();
    }

    let path = format!("{slug}.jpg");
    let bytes = Covers::get(&path).map(|file| file.data.into_owned());
    // 单张封面读取失败只丢这一张，界面回退首字母；None 也进缓存避免反复扫
    cache.insert(slug.to_string(), bytes.clone());
    bytes
}

/// 标题归一化成文件名。规则与生成脚本一致：小写、非字母数字折成 -、去首尾 -。
pub fn slug(title: &str) -> String {
    let mut builder = String::with_capacity(title.len());
    let mut pending_dash = false;

    for c in title.to_lowercase().chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if pending_dash && !builder.is_empty() {
                builder.push('-');
            }
            pending_dash = false;
            builder.push(c);
        } else {
            pending_dash = true;
        }
    }

    builder
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slug_matches_script_rules() {
        assert_eq!(slug("Stellaris"), "stellaris");
        assert_eq!(slug("Hearts of Iron IV"), "hearts-of-iron-iv");
        assert_eq!(slug("Imperator: Rome"), "imperator-rome");
        assert_eq!(slug("  --Cities__Skylines!!  "), "cities-skylines");
        assert_eq!(slug("!!!"), "");
    }

    #[test]
    fn colon_truncated_fallback() {
        // 主标题命中（covers 里有 stellaris.jpg），带后缀的名字也能拿到封面
        assert!(for_title("Stellaris").is_some() == covers_dir_has("stellaris.jpg"));
        assert!(for_title("Stellaris: Paragons").is_some() == covers_dir_has("stellaris.jpg"));
    }

    fn covers_dir_has(name: &str) -> bool {
        Covers::get(name).is_some()
    }
}
