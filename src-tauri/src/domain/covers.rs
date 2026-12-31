//! 游戏封面按标题 slug 匹配。开发时 Vite 资源尚未打包，直接读取生成目录。
//! 发布版复用网页封面，文件名由 vite.config.ts 保留。

#[cfg(dev)]
#[derive(rust_embed::RustEmbed)]
#[folder = "covers"]
struct Covers;

/// 未命中时由前端显示首字母。资源解析器可能回退首页，须校验 JPEG 文件头。
pub fn for_title(app: &tauri::AppHandle, title: &str) -> Option<Vec<u8>> {
    #[cfg(dev)]
    {
        let _ = app;
        find_cover(title, |path| {
            Covers::get(path).map(|file| file.data.into_owned())
        })
    }
    #[cfg(not(dev))]
    {
        let assets = app.asset_resolver();
        find_cover(title, |path| {
            let asset = assets.get(format!("assets/covers/{path}"))?;
            asset
                .bytes
                .starts_with(&[0xff, 0xd8, 0xff])
                .then_some(asset.bytes)
        })
    }
}

fn find_cover(title: &str, load: impl Fn(&str) -> Option<Vec<u8>>) -> Option<Vec<u8>> {
    let lookup = |name: &str| {
        let key = slug(name);
        if key.is_empty() {
            return None;
        }
        load(&format!("{key}.jpg"))
    };
    lookup(title).or_else(|| lookup(title.split_once(':')?.0))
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
        let load = |path: &str| (path == "stellaris.jpg").then_some(vec![1]);
        assert_eq!(find_cover("Stellaris", load), Some(vec![1]));
        assert_eq!(find_cover("Stellaris: Paragons", load), Some(vec![1]));
        assert_eq!(find_cover("Unknown", load), None);
        assert_eq!(find_cover("!!!", load), None);
    }
}
