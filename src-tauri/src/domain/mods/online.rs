//! 在线来源：Steam 公开详情接口，以及平台自身负责的订阅和下载页面。

use std::io::Read;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::manifest::numeric_id;

/// Steam 公开条目元数据；仅返回 HOI4 的可用条目。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkshopDetails {
    pub id: String,
    pub title: String,
}

#[derive(Deserialize)]
struct Response {
    response: Details,
}
#[derive(Deserialize)]
struct Details {
    publishedfiledetails: Vec<PublishedFile>,
}
#[derive(Deserialize)]
struct PublishedFile {
    publishedfileid: String,
    result: u32,
    #[serde(default)]
    consumer_app_id: u32,
    #[serde(default)]
    title: String,
}

/// Steam 工坊条目所属游戏；决定详情接口的应用过滤与页面链接。
#[derive(Debug, Clone, Copy)]
pub enum WorkshopGame {
    Hoi4,
    Cities,
}

impl WorkshopGame {
    fn app_id(self) -> u32 {
        match self {
            WorkshopGame::Hoi4 => 394360,
            WorkshopGame::Cities => 255710,
        }
    }

    fn label(self) -> &'static str {
        match self {
            WorkshopGame::Hoi4 => "HOI4",
            WorkshopGame::Cities => "都市天际线",
        }
    }

    /// 命令层传游戏名；未知游戏按 HOI4 兼容处理前先由调用方判定。
    pub(crate) fn from_game_name(game: &str) -> Option<WorkshopGame> {
        match super::mod_kind_for(game) {
            Ok(Some(super::Kind::Hoi4)) => Some(WorkshopGame::Hoi4),
            Ok(Some(super::Kind::Cities)) => Some(WorkshopGame::Cities),
            _ => None,
        }
    }
}

/// 查询 Steam 公开详情。网络或响应错误返回 MOD_IO，无效或其他游戏条目返回 MOD_INVALID。
pub fn lookup(game: &str, id: &str) -> Result<WorkshopDetails, String> {
    let workshop_game =
        WorkshopGame::from_game_name(game).ok_or("MOD_UNSUPPORTED: 当前游戏尚未适配")?;
    let app_id = workshop_game.app_id();
    let label = workshop_game.label();
    lookup_in_game(id, app_id, label)
}

fn lookup_in_game(id: &str, app_id: u32, label: &str) -> Result<WorkshopDetails, String> {
    if !numeric_id(id) {
        return Err("MOD_INVALID: Steam Workshop ID 无效".into());
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("MOD_IO: {e}"))?;
    let response = client
        .post("https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/")
        .form(&[("itemcount", "1"), ("publishedfileids[0]", id)])
        .send()
        .and_then(|response| response.error_for_status())
        .map_err(|e| format!("MOD_IO: {e}"))?;
    let mut bytes = Vec::new();
    response
        .take(2 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("MOD_IO: {e}"))?;
    if bytes.len() > 2 * 1024 * 1024 {
        return Err("MOD_IO: Steam 响应过大".into());
    }
    parse_details(id, &bytes, app_id, label)
}

fn parse_details(
    id: &str,
    bytes: &[u8],
    app_id: u32,
    label: &str,
) -> Result<WorkshopDetails, String> {
    let response: Response = serde_json::from_slice(bytes).map_err(|e| format!("MOD_IO: {e}"))?;
    let item = response
        .response
        .publishedfiledetails
        .into_iter()
        .find(|item| {
            item.publishedfileid == id && item.result == 1 && item.consumer_app_id == app_id
        })
        .ok_or_else(|| format!("MOD_INVALID: Steam 条目不存在、不可见或不属于 {label}"))?;
    Ok(WorkshopDetails {
        id: item.publishedfileid,
        title: item.title,
    })
}

fn page_url(source: &str, id: Option<&str>, app_id: u32) -> Result<String, String> {
    if id.is_some_and(|id| !numeric_id(id)) {
        return Err("MOD_INVALID: 在线模组 ID 无效".into());
    }
    match (source, id) {
        ("steam", None) => Ok(format!("https://steamcommunity.com/app/{app_id}/workshop/")),
        ("steam", Some(id)) => Ok(format!(
            "https://steamcommunity.com/sharedfiles/filedetails/?id={id}"
        )),
        ("paradox", None) => Ok("https://mods.paradoxplaza.com/".into()),
        ("paradox", Some(id)) => Ok(format!("https://mods.paradoxplaza.com/mods/{id}/")),
        _ => Err("MOD_INVALID: 在线模组来源无效".into()),
    }
}

/// 打开固定平台域名下的页面，系统关联浏览器启动失败返回 MOD_IO。
pub fn open_page(game: &str, source: &str, id: Option<&str>) -> Result<(), String> {
    let app_id = WorkshopGame::from_game_name(game)
        .ok_or("MOD_UNSUPPORTED: 当前游戏尚未适配")?
        .app_id();
    let url = page_url(source, id, app_id)?;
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
            return Err("MOD_IO: 打开平台页面失败".into());
        }
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("MOD_IO: {e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_game_and_platform_url() {
        let hoi4 = br#"{"response":{"publishedfiledetails":[{"publishedfileid":"12","result":1,"consumer_app_id":394360,"title":"Example"}]}}"#;
        assert_eq!(
            parse_details("12", hoi4, 394360, "HOI4").unwrap().title,
            "Example"
        );
        assert!(parse_details("13", hoi4, 394360, "HOI4").is_err());
        let cities = br#"{"response":{"publishedfiledetails":[{"publishedfileid":"12","result":1,"consumer_app_id":255710,"title":"CitiesMod"}]}}"#;
        assert_eq!(
            parse_details("12", cities, 255710, "都市天际线")
                .unwrap()
                .title,
            "CitiesMod"
        );
        assert!(parse_details("12", cities, 394360, "HOI4").is_err());
        assert!(page_url("steam", Some("12&x=3"), 255710).is_err());
        assert_eq!(
            page_url("paradox", Some("12"), 255710).unwrap(),
            "https://mods.paradoxplaza.com/mods/12/"
        );
        assert_eq!(
            page_url("steam", None, 255710).unwrap(),
            "https://steamcommunity.com/app/255710/workshop/"
        );
    }
}

/// 当前 Steam 登录用户的工坊缓存；未登录或没有缓存时由界面提示手动同步。
pub(super) fn cached_subscriptions() -> Result<Option<Vec<String>>, String> {
    #[cfg(target_os = "windows")]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let Some(root) = crate::domain::steam::read_steam_path() else {
            return Ok(None);
        };
        let user = RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey(r"Software\Valve\Steam\ActiveProcess")
            .and_then(|key| key.get_value::<u32, _>("ActiveUser"));
        let user = match user {
            Ok(0) => return Ok(None),
            Ok(id) => id,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(format!("MOD_IO: {e}")),
        };
        let path = root
            .join("userdata")
            .join(user.to_string())
            .join("ugc/394360_subscriptions.vdf");
        let file = match std::fs::File::open(path) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(format!("MOD_IO: {e}")),
        };
        let mut text = String::new();
        file.take(4 * 1024 * 1024 + 1)
            .read_to_string(&mut text)
            .map_err(|e| format!("MOD_IO: {e}"))?;
        parse_subscriptions(&text).map(Some)
    }
    #[cfg(not(target_os = "windows"))]
    Ok(None)
}

#[cfg(any(target_os = "windows", test))]
fn parse_subscriptions(text: &str) -> Result<Vec<String>, String> {
    let invalid = "MOD_IO: Steam 订阅缓存无效";
    let mut ids = Vec::new();
    let mut valid_game = false;
    let mut depth = 0usize;
    if text.len() > 4 * 1024 * 1024 || !text.trim_start().starts_with("\"subscribedfiles\"") {
        return Err(invalid.into());
    }
    for line in text.lines().map(str::trim) {
        match line {
            "{" => depth += 1,
            "}" => depth = depth.checked_sub(1).ok_or(invalid)?,
            _ => {
                let mut fields = line.split('"').skip(1).step_by(2);
                match (depth, fields.next(), fields.next()) {
                    (1, Some("appid"), Some("394360")) => valid_game = true,
                    (2, Some("publishedfileid"), Some(id)) if numeric_id(id) => {
                        ids.push(id.to_owned())
                    }
                    (2, Some("publishedfileid"), _) => return Err(invalid.into()),
                    _ => {}
                }
            }
        }
    }
    if !valid_game || depth != 0 {
        return Err(invalid.into());
    }
    ids.sort_unstable();
    ids.dedup();
    Ok(ids)
}

#[test]
fn subscription_cache_requires_game_and_complete_blocks() {
    let text =
        "\"subscribedfiles\"\n{\n\"appid\" \"394360\"\n\"0\"\n{\n\"publishedfileid\" \"123\"\n}\n}";
    assert_eq!(parse_subscriptions(text).unwrap(), ["123"]);
    assert!(parse_subscriptions(&text.replace("394360", "123")).is_err());
    assert!(parse_subscriptions(&text[..text.len() - 1]).is_err());
}
