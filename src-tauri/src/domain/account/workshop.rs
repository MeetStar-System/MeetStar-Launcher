//! Windows SteamUGC v016 只读查询。在 steam.rs 的进程级锁内使用随包 DLL，
//! 所有返回路径先释放查询再结束会话，条目编号以字符串跨 IPC 传输。

use super::steam::{wait_workshop_result, with_workshop};
use crate::domain::mods::online::{WorkshopItem, WorkshopPage, WorkshopSort};
use std::ffi::{c_void, CString};

// 随包 Windows x64 v016，核对 steamworks-sys 0.9.0 的 SteamUGCDetails_t 与 SteamUGCQueryCompleted_t。
// SDK 写入的布尔和枚举使用整型承接，避免创建非法 Rust 值。
#[repr(C)]
struct Details {
    id: u64,
    result: i32,
    file_type: i32,
    creator: u32,
    consumer: u32,
    title: [u8; 129],
    description: [u8; 8000],
    owner: u64,
    created: u32,
    updated: u32,
    added: u32,
    visibility: i32,
    banned: u8,
    accepted: u8,
    truncated: u8,
    tags: [u8; 1025],
    file: u64,
    preview_file: u64,
    filename: [u8; 260],
    size: i32,
    preview_size: i32,
    url: [u8; 256],
    up: u32,
    down: u32,
    score: f32,
    children: u32,
}

#[repr(C)]
struct Completed {
    handle: u64,
    result: i32,
    returned: u32,
    total: u32,
    cached: u8,
    cursor: [u8; 256],
}

const _: () = assert!(std::mem::size_of::<Details>() == 9776);
const _: () = assert!(std::mem::size_of::<Completed>() == 280);

type Interface = *mut c_void;
type ById = unsafe extern "C" fn(Interface, *mut u64, u32) -> u64;
type Create = unsafe extern "C" fn(Interface, i32, i32, u32, u32, u32) -> u64;
type Filter = unsafe extern "C" fn(Interface, u64, *const std::ffi::c_char) -> bool;
type SendQuery = unsafe extern "C" fn(Interface, u64) -> u64;
type Read = unsafe extern "C" fn(Interface, u64, u32, *mut Details) -> bool;
type Preview = unsafe extern "C" fn(Interface, u64, u32, *mut u8, u32) -> bool;
type State = unsafe extern "C" fn(Interface, u64) -> u32;
type Release = unsafe extern "C" fn(Interface, u64) -> bool;

struct Query {
    ugc: Interface,
    handle: u64,
    release: Release,
}
impl Drop for Query {
    fn drop(&mut self) {
        // 查询对象的生命周期限定在 with_workshop 回调内。
        unsafe {
            (self.release)(self.ugc, self.handle);
        }
    }
}

fn text(bytes: &[u8]) -> String {
    let end = bytes.iter().position(|&b| b == 0).unwrap_or(bytes.len());
    String::from_utf8_lossy(&bytes[..end]).trim().to_owned()
}

/// 只返回当前游戏的社区条目。缺少导出、查询超时或回执异常时让页面提供重试。
pub(super) fn search(
    app_id: u32,
    query: &str,
    sort: WorkshopSort,
    page: u32,
    tag: &str,
) -> Result<WorkshopPage, String> {
    const MISSING: &str = "MOD_UNSUPPORTED: 缺少 Steam 工坊查询接口";
    const FAILURE: &str = "MOD_IO: Steam 工坊查询失败";
    let ranking = match sort {
        WorkshopSort::Recent => 19,
        WorkshopSort::Relevant if !query.is_empty() => 11,
        _ => 3,
    };
    with_workshop(app_id, |library, ugc, utils| unsafe {
        let create = library
            .get::<Create>(b"SteamAPI_ISteamUGC_CreateQueryAllUGCRequestPage")
            .map_err(|_| MISSING)?;
        let release = library
            .get::<Release>(b"SteamAPI_ISteamUGC_ReleaseQueryUGCRequest")
            .map_err(|_| MISSING)?;
        let send = library
            .get::<SendQuery>(b"SteamAPI_ISteamUGC_SendQueryUGCRequest")
            .map_err(|_| MISSING)?;
        let read = library
            .get::<Read>(b"SteamAPI_ISteamUGC_GetQueryUGCResult")
            .map_err(|_| MISSING)?;
        let preview = library
            .get::<Preview>(b"SteamAPI_ISteamUGC_GetQueryUGCPreviewURL")
            .map_err(|_| MISSING)?;
        let state = library
            .get::<State>(b"SteamAPI_ISteamUGC_GetItemState")
            .map_err(|_| MISSING)?;
        // 发布工具可能有独立 App ID，只按消费游戏限定查询。
        let direct = query.parse::<u64>().ok();
        let handle = if let Some(mut id) = direct {
            let by_id = library
                .get::<ById>(b"SteamAPI_ISteamUGC_CreateQueryUGCDetailsRequest")
                .map_err(|_| MISSING)?;
            by_id(ugc, &mut id, 1)
        } else {
            create(ugc, ranking, 0, 0, app_id, page)
        };
        if handle == u64::MAX {
            return Err(FAILURE.into());
        }
        let _guard = Query {
            ugc,
            handle,
            release: *release,
        };
        for (symbol, value) in [
            ("SteamAPI_ISteamUGC_SetSearchText", query),
            ("SteamAPI_ISteamUGC_AddRequiredTag", tag),
        ] {
            if value.is_empty() || direct.is_some() {
                continue;
            }
            let set = library
                .get::<Filter>(symbol.as_bytes())
                .map_err(|_| MISSING)?;
            let input = CString::new(value).map_err(|_| "MOD_INVALID: 工坊搜索包含空字符")?;
            if !set(ugc, handle, input.as_ptr()) {
                return Err(FAILURE.into());
            }
        }
        let call = send(ugc, handle);
        let mut response: Completed = std::mem::zeroed();
        wait_workshop_result(library, utils, call, 3401, &mut response, FAILURE)?;
        if response.handle != handle || response.result != 1 || response.returned > 50 {
            return Err(format!("{FAILURE} ({})", response.result));
        }
        let mut items = Vec::new();
        for index in 0..response.returned {
            let mut item: Details = std::mem::zeroed();
            if !read(ugc, handle, index, &mut item) {
                return Err(FAILURE.into());
            }
            if item.result != 1
                || item.id == 0
                || direct.is_some_and(|id| id != item.id)
                || item.consumer != app_id
                || item.file_type != 0
                || item.banned != 0
            {
                continue;
            }
            let mut url = [0u8; 2048];
            let preview = if preview(ugc, handle, index, url.as_mut_ptr(), url.len() as u32) {
                crate::domain::mods::online::preview_url(&text(&url)).map(String::from)
            } else {
                None
            };
            items.push(WorkshopItem {
                id: item.id.to_string(),
                title: text(&item.title),
                description: text(&item.description),
                tags: text(&item.tags)
                    .split(',')
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && s.len() <= 64)
                    .map(str::to_owned)
                    .collect(),
                preview,
                updated: item.updated,
                subscribed: state(ugc, item.id) & 1 != 0,
            })
        }
        Ok(WorkshopPage {
            total: response.total,
            items,
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "需要 Steam 和外部网络，只读取公开图片及详情"]
    fn live_workshop_metadata() {
        let first = search(394360, "", WorkshopSort::Popular, 1, "").unwrap();
        let item = first
            .items
            .iter()
            .find(|item| item.preview.is_some())
            .unwrap();
        assert!(
            crate::domain::mods::online::lookup_in_game(&item.id, 394360, "hoi4").is_ok(),
            "lookup"
        );
        let url = item.preview.as_ref().unwrap();
        assert!(
            tauri::async_runtime::block_on(crate::domain::mods::online::preview(url)).is_ok(),
            "image"
        );
    }

    #[test]
    #[ignore = "需要运行 Steam 并登录拥有 HOI4 的账号，仅查询"]
    fn live_workshop_search() {
        let first = search(394360, "", WorkshopSort::Popular, 1, "").unwrap();
        assert!(first.total > 50 && !first.items.is_empty());
        assert!(first.items.iter().all(|item| !item.title.is_empty()));
        assert!(first.items.iter().any(|item| item.preview.is_some()));
        let item = &first.items[0];
        let direct = search(394360, &item.id, WorkshopSort::Relevant, 1, "").unwrap();
        assert_eq!(direct.items.first().unwrap().id, item.id);
        let tag = item.tags.first().unwrap();
        let tagged = search(394360, "", WorkshopSort::Recent, 1, tag).unwrap();
        assert!(tagged.items.iter().any(|row| row.tags.contains(tag)));
        let second = search(394360, "", WorkshopSort::Popular, 2, "").unwrap();
        assert!(!second.items.is_empty() && second.items[0].id != first.items[0].id);
        let results = search(394360, "Kaiserreich", WorkshopSort::Relevant, 1, "").unwrap();
        assert!(results
            .items
            .iter()
            .any(|item| item.title.to_lowercase().contains("kaiserreich")));
    }
}
