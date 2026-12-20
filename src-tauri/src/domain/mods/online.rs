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
