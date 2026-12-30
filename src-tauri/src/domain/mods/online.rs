//! 在线来源：工坊条目归属、来源页与按游戏保留的订阅操作记录。下载由平台负责。

use std::io::Read;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::manifest::numeric_id;

/// 只接受已登记的浏览排序，相关度在空搜索时回落热门。
#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub(crate) enum WorkshopSort {
    Popular,
    Recent,
    Relevant,
}

/// Steam 的匹配总数包含被条目类型守卫过滤的结果，分页以原始总数为准。
#[derive(Serialize)]
pub(crate) struct WorkshopPage {
    pub(crate) total: u32,
    pub(crate) items: Vec<WorkshopItem>,
}

/// 工坊结果只携带展示数据，订阅时仍由宿主复核条目归属。
#[derive(Serialize)]
pub(crate) struct WorkshopItem {
    pub(crate) id: String,
    pub(crate) title: String,
    pub(crate) description: String,
    pub(crate) tags: Vec<String>,
    pub(crate) preview: Option<String>,
    pub(crate) updated: u32,
    pub(crate) subscribed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) details: Option<WorkshopMetadata>,
}

/// 按编号查询的公开信息，统计读取失败时保留空值以区别真实的零。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkshopMetadata {
    pub(crate) owner_id: Option<String>,
    pub(crate) created: u32,
    pub(crate) size: Option<u32>,
    pub(crate) votes_up: u32,
    pub(crate) votes_down: u32,
    pub(crate) subscribers: Option<u64>,
    pub(crate) favorites: Option<u64>,
    pub(crate) visitors: Option<u64>,
    pub(crate) previews: Vec<String>,
    pub(crate) children: Vec<String>,
}

/// 拒绝不可表示为 SDK 字符串的输入，分页从 1 开始。
pub(crate) fn search(
    kind: super::Kind,
    query: &str,
    sort: WorkshopSort,
    page: u32,
    tag: &str,
) -> Result<WorkshopPage, String> {
    if !(1..=1000).contains(&page)
        || query.len() > 128
        || tag.len() > 64
        || query.contains(char::is_control)
        || tag.contains(char::is_control)
    {
        return Err("MOD_INVALID: 工坊查询参数无效".into());
    }
    crate::domain::account::workshop_search(kind.app_id(), query.trim(), sort, page, tag.trim())
}

/// SDK 结果和 IPC 入参共用同一来源限制，拒绝重定向到外部站点。
pub(crate) fn preview_url(input: &str) -> Option<reqwest::Url> {
    if input.len() > 2048 {
        return None;
    }
    let mut url = reqwest::Url::parse(input).ok()?;
    if url.scheme() != "https"
        || !matches!(
            url.host_str(),
            Some("images.steamusercontent.com" | "steamuserimages-a.akamaihd.net")
        )
        || !url.path().starts_with("/ugc/")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return None;
    }
    url.set_query(Some("imw=480&imh=320&ima=fit&impolicy=Letterbox"));
    url.set_fragment(None);
    Some(url)
}

/// 只读取有界的工坊预览图，网络失败或内容异常由前端显示占位图。
pub(crate) async fn preview(input: &str) -> Result<Vec<u8>, String> {
    const MAX: usize = 4 * 1024 * 1024;
    const ERROR: &str = "MOD_IO: 工坊预览图不可用";
    let url = preview_url(input).ok_or("MOD_INVALID: 工坊预览地址无效")?;
    static CLIENT: std::sync::OnceLock<Result<reqwest::Client, reqwest::Error>> =
        std::sync::OnceLock::new();
    let client = CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(12))
                .build()
        })
        .as_ref()
        .map_err(|_| ERROR)?;
    let mut response = client.get(url).send().await.map_err(|_| ERROR)?;
    if !response.status().is_success() || response.content_length().is_some_and(|n| n > MAX as u64)
    {
        return Err(ERROR.into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| ERROR)? {
        if bytes.len() + chunk.len() > MAX {
            return Err(ERROR.into());
        }
        bytes.extend_from_slice(&chunk);
    }
    if !(bytes.starts_with(&[0xff, 0xd8, 0xff])
        || bytes.starts_with(b"\x89PNG")
        || bytes.starts_with(b"GIF8")
        || (bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP")))
    {
        return Err(ERROR.into());
    }
    Ok(bytes)
}

#[test]
fn preview_rejects_foreign_sources() {
    assert!(preview_url("https://images.steamusercontent.com/ugc/1/x/").is_some());
    for invalid in [
        "https://images.steamusercontent.com.example.org/ugc/1/",
        "file:///ugc/1/",
        "https://steamuserimages-a.akamaihd.net/other",
        "http://images.steamusercontent.com/ugc/1/",
    ] {
        assert!(preview_url(invalid).is_none());
    }
}

/// Steam 公开条目元数据；仅返回当前游戏 的可用条目。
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

/// 查询 Steam 公开详情。网络或响应错误返回 MOD_IO，无效或其他游戏条目返回 MOD_INVALID。
pub fn lookup(game: &str, id: &str) -> Result<WorkshopDetails, String> {
    let workshop_game = super::mod_kind_for(game)?.ok_or("MOD_UNSUPPORTED: 当前游戏尚未适配")?;
    let app_id = workshop_game.app_id();
    let label = workshop_game.storage_id();
    lookup_in_game(id, app_id, label)
}

/// 订阅前验证工坊条目属于目标游戏，网络或归属异常时不发送订阅请求。
pub(crate) fn lookup_in_game(
    id: &str,
    app_id: u32,
    label: &str,
) -> Result<WorkshopDetails, String> {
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
    let app_id = super::mod_kind_for(game)?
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
pub(super) fn cached_subscriptions(app_id: u32) -> Result<Option<Vec<String>>, String> {
    #[cfg(not(target_os = "windows"))]
    let _ = app_id;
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
            .join("ugc")
            .join(format!("{app_id}_subscriptions.vdf"));
        let file = match std::fs::File::open(path) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(format!("MOD_IO: {e}")),
        };
        let mut text = String::new();
        file.take(4 * 1024 * 1024 + 1)
            .read_to_string(&mut text)
            .map_err(|e| format!("MOD_IO: {e}"))?;
        parse_subscriptions(&text, app_id).map(Some)
    }
    #[cfg(not(target_os = "windows"))]
    Ok(None)
}

#[cfg(any(target_os = "windows", test))]
fn parse_subscriptions(text: &str, expected: u32) -> Result<Vec<String>, String> {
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
                    (1, Some("appid"), Some(value)) if value.parse::<u32>() == Ok(expected) => {
                        valid_game = true
                    }
                    (1, Some("appid"), _) => return Err(invalid.into()),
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
    assert_eq!(parse_subscriptions(text, 394360).unwrap(), ["123"]);
    assert_eq!(
        parse_subscriptions(&text.replace("394360", "236850"), 236850).unwrap(),
        ["123"]
    );
    assert!(parse_subscriptions(&text.replace("394360", "236850"), 394360).is_err());
    assert!(parse_subscriptions(&text[..text.len() - 1], 394360).is_err());
}

use std::collections::BTreeMap;
use std::path::Path;

fn read_names(path: &Path) -> Result<BTreeMap<String, String>, String> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(e) => return Err(format!("MOD_IO: {e}")),
    };
    let names: BTreeMap<String, String> =
        serde_json::from_slice(&bytes).map_err(|e| format!("MOD_IO: {e}"))?;
    if names.keys().any(|id| !numeric_id(id)) {
        return Err("MOD_IO: 工坊历史编号无效".into());
    }
    Ok(names)
}

pub(super) fn workshop_names(kind: super::Kind) -> Result<BTreeMap<String, String>, String> {
    read_names(&super::packs_path(kind).with_extension("workshop.json"))
}

fn save_name(path: &Path, id: &str, title: Option<&str>) -> Result<(), String> {
    if !numeric_id(id) {
        return Err("MOD_INVALID: 工坊编号无效".into());
    }
    let mut names = read_names(path)?;
    if let Some(title) = title.filter(|s| !s.trim().is_empty()) {
        names.insert(id.into(), title.chars().take(256).collect());
    } else {
        names
            .entry(id.into())
            .or_insert_with(|| format!("steam:{id}"));
    }
    let bytes = serde_json::to_vec(&names).map_err(|e| format!("MOD_IO: {e}"))?;
    super::atomic_write(path, &bytes).map_err(|e| format!("MOD_IO: {e}"))
}

/// 在游戏库锁内记录已成功操作的条目。记录失败不撤销 Steam 已完成的变更。
pub(crate) fn remember(kind: super::Kind, id: &str, title: Option<&str>) -> Result<(), String> {
    save_name(
        &super::packs_path(kind).with_extension("workshop.json"),
        id,
        title,
    )
}

#[test]
fn workshop_history_survives_removal_and_keeps_known_names() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("hoi4.workshop.json");
    save_name(&path, "42", Some("Example")).unwrap();
    save_name(&path, "42", None).unwrap();
    assert_eq!(read_names(&path).unwrap()["42"], "Example");
    assert!(read_names(&temp.path().join("eu4.workshop.json"))
        .unwrap()
        .is_empty());
    std::fs::write(&path, b"broken").unwrap();
    assert!(save_name(&path, "99", None).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), b"broken");
}
