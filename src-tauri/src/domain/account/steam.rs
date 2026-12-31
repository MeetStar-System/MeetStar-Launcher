//! Steam 库扫描 + Steamworks 取票（FFI 直调随包分发的 steam_api64.dll）。
//!
//! 分层：
//! - `find_paradox_games`：扫 Steam 库 appmanifest，只认游戏根目录有
//!   launcher-settings.json 的 Paradox 游戏（官方启动器 findAllSteamGames 同规则）
//! - `resolve_app_id`：显式参数 → MEETSTAR_STEAM_APPID → exe 同目录 steam_appid.txt
//!   → 本机 Steam 库最近更新的 Paradox 游戏
//! - `acquire_ticket`：Steamworks `ISteamUser::GetAuthSessionTicket`（旧式
//!   AuthSessionTicket，greenworks/官方启动器同一接口；不用 GetAuthTicketForWebApi，
//!   本机这版 steam_api64 无该导出）
//!
//! FFI 设计：不用 steamworks-rs（避免引入整包绑定与版本对齐负担），只声明
//! 经 libloading 从绝对路径加载 steam_api64.dll，取票和工坊订阅共用初始化锁；
//! 选平坦导出而非虚表槽位调用的理由见下方「Steamworks FFI」小节。

use std::ffi::c_void;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;

use super::errors::{AccountError, AccountErrorKind};

// ---------- Steam 库扫描（与主仓 steam.rs 同规则，但服务账户语义：按 LastUpdated 排序） ----------

/// Steam 库里的一款游戏。`app_id` 即 `appmanifest_<id>.acf` 的文件名数字。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamGame {
    pub app_id: u32,
    pub name: String,
    pub install_dir: String,
}

/// 按最近更新时间倒序返回，第一个即默认选择。
pub fn find_paradox_games() -> Vec<SteamGame> {
    find_paradox_games_in(&enumerate_library_roots())
}

pub fn find_paradox_games_payload() -> serde_json::Value {
    serde_json::to_value(find_paradox_games()).unwrap_or_else(|_| serde_json::json!([]))
}

/// 由调用方给定库根目录（测试用，避免依赖本机注册表）。
pub fn find_paradox_games_in(library_roots: &[PathBuf]) -> Vec<SteamGame> {
    let mut games: Vec<(SteamGame, u64)> = Vec::new();
    let mut seen: Vec<u32> = Vec::new();

    for library in library_roots {
        let steam_apps = library.join("steamapps");
        if !steam_apps.is_dir() {
            continue;
        }
        let Ok(entries) = fs::read_dir(&steam_apps) else {
            continue;
        };

        for entry in entries.flatten() {
            let file_name = entry.file_name();
            let file_name = file_name.to_string_lossy();
            if !file_name.starts_with("appmanifest_") || !file_name.ends_with(".acf") {
                continue;
            }
            let Ok(text) = fs::read_to_string(entry.path()) else {
                continue;
            };

            let app_id = match vdf_field(&text, "appid").and_then(|v| v.parse().ok()) {
                Some(id) if id > 0 => id,
                _ => continue,
            };
            if seen.contains(&app_id) {
                continue;
            }

            let install_dir = match vdf_field(&text, "installdir") {
                Some(dir) => dir,
                None => continue,
            };
            let last_updated = vdf_field(&text, "LastUpdated")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0u64);
            let name = vdf_field(&text, "name").unwrap_or_else(|| install_dir.clone());

            // 只认 Paradox 自己的游戏：游戏根目录必须有启动器入口文件
            let settings_path = steam_apps
                .join("common")
                .join(&install_dir)
                .join("launcher-settings.json");
            if settings_path.exists() {
                seen.push(app_id);
                games.push((
                    SteamGame {
                        app_id,
                        name,
                        install_dir,
                    },
                    last_updated,
                ));
            }
        }
    }

    games.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.name.cmp(&b.0.name)));
    games.into_iter().map(|(game, _)| game).collect()
}

/// Steam 根目录 + libraryfolders.vdf 里的其它库根目录。
fn enumerate_library_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    let Some(steam_root) = resolve_steam_root() else {
        return roots;
    };

    roots.push(steam_root.clone());
    let vdf = steam_root.join("steamapps").join("libraryfolders.vdf");
    let Ok(text) = fs::read_to_string(&vdf) else {
        return roots;
    };

    for path in vdf_path_values(&text) {
        let key = path.to_lowercase();
        if Path::new(&path).exists()
            && !roots
                .iter()
                .any(|root| root.to_string_lossy().to_lowercase() == key)
        {
            roots.push(PathBuf::from(path));
        }
    }
    roots
}

/// 注册表里的 Steam 安装路径；取不到就返回 None（不猜常见目录，避免误判）。
#[cfg(target_os = "windows")]
fn resolve_steam_root() -> Option<PathBuf> {
    let candidates = [
        (
            winreg::enums::HKEY_CURRENT_USER,
            r"Software\Valve\Steam",
            "SteamPath",
        ),
        (
            winreg::enums::HKEY_LOCAL_MACHINE,
            r"SOFTWARE\WOW6432Node\Valve\Steam",
            "InstallPath",
        ),
    ];

    for (hive, subkey, value) in candidates {
        let key = winreg::RegKey::predef(hive).open_subkey(subkey).ok()?;
        let path: String = key.get_value(value).ok()?;
        if path.trim().is_empty() {
            continue;
        }
        let normalized = path.replace('/', "\\");
        if Path::new(&normalized).is_dir() {
            return Some(PathBuf::from(normalized));
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn resolve_steam_root() -> Option<PathBuf> {
    let home = std::env::var_os("HOME")?;
    let path = PathBuf::from(home)
        .join("Library")
        .join("Application Support")
        .join("Steam");
    path.is_dir().then_some(path)
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn resolve_steam_root() -> Option<PathBuf> {
    compile_error!("本阶段仅支持 Windows 与 macOS")
}

/// VDF 键值读取：只处理 `"key"  "value"` 形态（与主仓 steam.rs 同约束）。
fn vdf_field(text: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\"");
    let idx = text.find(&needle)?;
    let after = text[idx + needle.len()..].trim_start();
    let value = after.strip_prefix('"')?;
    let end = value.find('"')?;
    Some(value[..end].to_string())
}

fn vdf_path_values(text: &str) -> Vec<String> {
    let mut values = Vec::new();
    let needle = "\"path\"";
    let mut offset = 0usize;
    while let Some(found) = text[offset..].find(needle) {
        let idx = offset + found;
        let after = text[idx + needle.len()..].trim_start();
        if let Some(value) = after.strip_prefix('"') {
            if let Some(end) = value.find('"') {
                values.push(value[..end].replace("\\\\", "\\"));
            }
        }
        offset = idx + needle.len();
    }
    values
}

// ---------- AppId 解析与取票 ----------

/// 解析 AppId 并说明来源：显式参数 → 环境变量 → exe 同目录 steam_appid.txt →
/// 本机 Steam 库里的 Paradox 游戏。最后一档是官方启动器独立运行时的做法，覆盖绝大多数用户。
/// 返回 (app_id, 来源说明)。
pub fn resolve_app_id(explicit_app_id: u32) -> (u32, String) {
    if explicit_app_id > 0 {
        return (explicit_app_id, "explicit".into());
    }

    if let Some(text) = std::env::var_os("MEETSTAR_STEAM_APPID") {
        if let Ok(value) = text.to_string_lossy().parse::<u32>() {
            if value > 0 {
                return (value, "env".into());
            }
        }
    }

    let file = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.join("steam_appid.txt")));
    if let Some(file) = file {
        if let Ok(text) = fs::read_to_string(&file) {
            if let Ok(value) = text.trim().parse::<u32>() {
                if value > 0 {
                    return (value, "file".into());
                }
            }
        }
    }

    let detected = find_paradox_games();
    match detected.first() {
        Some(game) => (game.app_id, game.name.clone()),
        None => (0, String::new()),
    }
}

/// 解析 steam_api64.dll：MEETSTAR_STEAM_DLL 显式指定 → 应用目录 → 内嵌释放 → 数据目录。
///
/// 应用目录命中即返回（安装器版由 bundle resources 落盘，dev 构建由 tauri-build
/// 把资源拷到 target 目录）；两处都缺时把构建期内嵌的 DLL 字节释放出来——便携版
/// 单 exe 没有随包文件，这是它唯一的 DLL 来源。
pub fn resolve_library_path() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("MEETSTAR_STEAM_DLL") {
        let path = PathBuf::from(path);
        if path.is_file() {
            return Some(path);
        }
    }

    if let Some(exe_dir) = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(std::path::Path::to_path_buf))
    {
        let beside_exe = exe_dir.join(LIBRARY_FILE_NAME);
        if beside_exe.is_file() {
            return Some(beside_exe);
        }
        if let Some(path) = ensure_library_file(&exe_dir) {
            return Some(path);
        }
    }

    let data_dir = crate::domain::config::default_directory();
    ensure_library_file(&data_dir)
}

const LIBRARY_FILE_NAME: &str = "steam_api64.dll";

/// 把内嵌的 steam_api64.dll 字节释放到 `dir`，返回完整路径。
///
/// 已有同名文件直接复用（安装器/便携版重复启动不重写）；释放采用临时文件 + 原子
/// 改名，中断残留不会留下半个 DLL。exe 目录可能没有写权限（Program Files 安装），
/// 失败交由调用方回落数据目录。构建期未内嵌（macOS、无 accounts 的 CI 构建）返回
/// `None`。
fn ensure_library_file(dir: &Path) -> Option<PathBuf> {
    let bytes = super::steam_dll::EMBEDDED_STEAM_DLL?;
    let target = dir.join(LIBRARY_FILE_NAME);
    if target.is_file() {
        return Some(target);
    }
    if fs::create_dir_all(dir).is_err() {
        return None;
    }
    let temp = dir.join(format!("{LIBRARY_FILE_NAME}.{}", std::process::id()));
    fs::write(&temp, bytes).ok()?;
    if fs::rename(&temp, &target).is_err() {
        // 目标在两次检查之间被其他进程创建：内容同源，直接采用即可
        let _ = fs::remove_file(&temp);
        return if target.is_file() { Some(target) } else { None };
    }
    Some(target)
}

/// Steam 票据：appId 与十六进制 AuthSessionTicket。
#[derive(Serialize, serde::Deserialize)]
pub struct SteamTicket {
    pub app_id: u32,
    pub ticket_hex: String,
}

/// 各平台绑定的可用性快照。`ready=false` 时 `reason` 说明缺什么，
/// 前端据此禁用按钮并显示原因，避免「点了才报错」。
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformReadiness {
    pub platform: &'static str,
    pub ready: bool,
    pub reason: Option<String>,
}

/// Steam 绑定可用性检查（不加载 DLL、不触碰 Steamworks 状态）。
pub fn check_readiness() -> PlatformReadiness {
    if resolve_library_path().is_none() {
        return PlatformReadiness {
            platform: "steam",
            ready: false,
            reason: Some(
                "缺少 steam_api64.dll：安装包不完整，或用 MEETSTAR_STEAM_DLL 指定路径".into(),
            ),
        };
    }
    if !is_steam_running() {
        return PlatformReadiness {
            platform: "steam",
            ready: false,
            reason: Some("Steam 客户端未运行：先启动并登录 Steam".into()),
        };
    }

    let (app_id, _) = resolve_app_id(0);
    if app_id > 0 {
        PlatformReadiness {
            platform: "steam",
            ready: true,
            reason: None,
        }
    } else {
        PlatformReadiness {
            platform: "steam",
            ready: false,
            reason: Some(
                "本机没有可用的 Steam AppId：未在 Steam 库里找到 Paradox 游戏，也没有 steam_appid.txt".into(),
            ),
        }
    }
}

fn is_steam_running() -> bool {
    process_exists("steam")
}

#[cfg(target_os = "windows")]
fn process_exists(name: &str) -> bool {
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    const INVALID_HANDLE: HANDLE = -1isize as HANDLE;
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot == INVALID_HANDLE {
        return false;
    }

    let mut entry = PROCESSENTRY32W {
        dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
        ..unsafe { std::mem::zeroed() }
    };
    let mut found = false;
    unsafe {
        if Process32FirstW(snapshot, &mut entry) != 0 {
            loop {
                let length = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let process_name = String::from_utf16_lossy(&entry.szExeFile[..length]);
                if process_name.eq_ignore_ascii_case(&format!("{name}.exe")) {
                    found = true;
                    break;
                }
                if Process32NextW(snapshot, &mut entry) == 0 {
                    break;
                }
            }
        }
        windows_sys::Win32::Foundation::CloseHandle(snapshot);
    }
    found
}

#[cfg(target_os = "macos")]
fn process_exists(name: &str) -> bool {
    let output = std::process::Command::new("pgrep")
        .arg("-x")
        .arg(name)
        .output();
    output.map(|out| out.status.success()).unwrap_or(false)
}

// ---------- Steamworks FFI ----------
//
// 全部经「平坦导出」直调（SteamAPI_ISteamUser_* / SteamAPI_SteamUser_v021 形态，
// SDK ≥1.58 标准；随包 steam_api64.dll 实测含全套导出）。虚表槽位调用已否决：
// 槽位序随接口版本漂移，调错签名即 access violation（实机验证过）。

type InitFn = unsafe extern "system" fn() -> i32;
type ShutdownFn = unsafe extern "system" fn();
type RunCallbacksFn = unsafe extern "system" fn();
type GetUserFn = unsafe extern "system" fn() -> *mut c_void;
type GetUtilsFn = unsafe extern "system" fn() -> *mut c_void;
/// SteamAPI_ISteamUser_BLoggedOn(this) -> bool
type UserBLoggedOnFn = unsafe extern "system" fn(this: *mut c_void) -> i32;
/// SteamAPI_ISteamUser_GetAuthSessionTicket(this, pTicket, cbMaxTicket, pcbTicket, pIdentity) -> HAuthTicket
type UserGetAuthSessionTicketFn = unsafe extern "system" fn(
    this: *mut c_void,
    ticket: *mut u8,
    max_ticket: i32,
    ticket_size: *mut u32,
    identity: *const c_void,
) -> u32;
/// SteamAPI_ISteamUtils_GetAppID(this) -> uint32
type UtilsGetAppIdFn = unsafe extern "system" fn(this: *mut c_void) -> u32;

struct SteamworksApi {
    init: InitFn,
    shutdown: ShutdownFn,
    run_callbacks: RunCallbacksFn,
    steam_user: GetUserFn,
    steam_utils: GetUtilsFn,
    user_b_logged_on: UserBLoggedOnFn,
    user_get_auth_session_ticket: UserGetAuthSessionTicketFn,
    utils_get_app_id: UtilsGetAppIdFn,
}

/// 取票与订阅查询全程持锁：Init/Shutdown 是进程级单例状态，并发取票会互相踩。
static STEAM_LOCK: Mutex<()> = Mutex::new(());

#[cfg(target_os = "windows")]
use super::WorkshopChange;

/// 使用指定游戏的订阅列表验证变更，回执成功后才更新 ID。
/// 初始化、订阅变化或回执失败均返回错误，调用方保留本机文件。
#[cfg(target_os = "windows")]
pub(super) fn workshop_subscriptions(
    expected_app_id: u32,
    change: Option<WorkshopChange>,
) -> Result<Vec<String>, String> {
    type Count = unsafe extern "C" fn(*mut c_void) -> u32;
    type Items = unsafe extern "C" fn(*mut c_void, *mut u64, u32) -> u32;
    const MISSING: &str = "MOD_UNSUPPORTED: 缺少兼容的 Steamworks 工坊接口";
    with_workshop(expected_app_id, |library, ugc, utils| unsafe {
        let count = library
            .get::<Count>(b"SteamAPI_ISteamUGC_GetNumSubscribedItems")
            .map_err(|_| MISSING)?;
        let items = library
            .get::<Items>(b"SteamAPI_ISteamUGC_GetSubscribedItems")
            .map_err(|_| MISSING)?;
        let size = count(ugc);
        if size > 100_000 {
            return Err("MOD_IO: Steam 订阅数量超限".into());
        }
        let mut ids = vec![0u64; size as usize];
        if size > 0 {
            let written = items(ugc, ids.as_mut_ptr(), size);
            if written != size || count(ugc) != size || ids.contains(&0) {
                return Err("MOD_IO: Steam 订阅变化，请重新同步".into());
            }
        }
        if let Some(action) = change {
            update_subscriptions(&mut ids, action, |id| {
                change_item(library, ugc, utils, id, action)
            })?;
        }
        Ok(ids.into_iter().map(|id| id.to_string()).collect())
    })
}

/// 在同一把锁内校验当前账号与游戏，调用方须在会话结束前释放所有工坊句柄。
#[cfg(target_os = "windows")]
pub(super) fn with_workshop<T>(
    expected_app_id: u32,
    action: impl FnOnce(&libloading::Library, *mut c_void, *mut c_void) -> Result<T, String>,
) -> Result<T, String> {
    use libloading::Library;
    use std::sync::OnceLock;
    type LoggedOn = unsafe extern "C" fn(*mut c_void) -> bool;
    type Interface = unsafe extern "C" fn() -> *mut c_void;
    const FAILURE: &str = "MOD_IO: 请启动 Steam 并登录拥有该游戏的账号";
    const MISSING: &str = "MOD_UNSUPPORTED: 缺少兼容的 Steamworks 工坊接口";
    static LIBRARY: OnceLock<Library> = OnceLock::new();
    let _guard = STEAM_LOCK.lock().map_err(|_| "MOD_IO: Steam 接口不可用")?;
    if !is_steam_running() {
        return Err(FAILURE.into());
    }
    if LIBRARY.get().is_none() {
        let path = resolve_library_path()
            .filter(|p| p.is_absolute())
            .ok_or(MISSING)?;
        // Steam 注册了线程局部状态，保留 DLL 句柄直至进程退出。
        let library = unsafe { Library::new(path) }.map_err(|_| MISSING)?;
        LIBRARY.set(library).map_err(|_| MISSING)?;
    }
    let library = LIBRARY.get().ok_or(MISSING)?;
    // 下列平坦导出签名对应随包的 v016，缺少任一符号时不初始化。
    unsafe {
        let init = library
            .get::<unsafe extern "C" fn() -> bool>(b"SteamAPI_Init")
            .map_err(|_| MISSING)?;
        let shutdown = library
            .get::<ShutdownFn>(b"SteamAPI_Shutdown")
            .map_err(|_| MISSING)?;
        let utils = library
            .get::<Interface>(b"SteamAPI_SteamUtils_v010")
            .map_err(|_| MISSING)?;
        let app_id = library
            .get::<UtilsGetAppIdFn>(b"SteamAPI_ISteamUtils_GetAppID")
            .map_err(|_| MISSING)?;
        let user = library
            .get::<Interface>(b"SteamAPI_SteamUser_v021")
            .map_err(|_| MISSING)?;
        let logged_on = library
            .get::<LoggedOn>(b"SteamAPI_ISteamUser_BLoggedOn")
            .map_err(|_| MISSING)?;
        let ugc = library
            .get::<Interface>(b"SteamAPI_SteamUGC_v016")
            .map_err(|_| MISSING)?;
        let previous = ["SteamAppId", "SteamGameId"].map(|key| (key, std::env::var_os(key)));
        for (key, _) in &previous {
            std::env::set_var(key, expected_app_id.to_string());
        }
        let initialized = init();
        for (key, value) in previous {
            match value {
                Some(v) => std::env::set_var(key, v),
                None => std::env::remove_var(key),
            }
        }
        if !initialized {
            return Err(FAILURE.into());
        }
        let result = (|| {
            let utils = utils();
            let user = user();
            let ugc = ugc();
            if utils.is_null()
                || app_id(utils) != expected_app_id
                || user.is_null()
                || !logged_on(user)
                || ugc.is_null()
            {
                return Err(FAILURE.into());
            }
            action(library, ugc, utils)
        })();
        shutdown();
        result
    }
}

#[cfg(target_os = "windows")]
fn update_subscriptions(
    ids: &mut Vec<u64>,
    action: WorkshopChange,
    send: impl FnOnce(u64) -> Result<(), String>,
) -> Result<(), String> {
    match action {
        WorkshopChange::Subscribe(id) => {
            if id == 0 {
                return Err("MOD_INVALID: 工坊编号无效".into());
            }
            if !ids.contains(&id) {
                send(id)?;
                ids.push(id);
            }
        }
        WorkshopChange::Unsubscribe(id) => {
            if id == 0 || !ids.contains(&id) {
                return Err("MOD_MISSING: 当前账号未订阅此条目".into());
            }
            send(id)?;
            ids.retain(|v| *v != id);
        }
    }
    Ok(())
}

// SDK 订阅和退订回执有相同的 Windows 布局，回调编号分别是远程存储基数 1300 加 13 和 15。
#[cfg(target_os = "windows")]
unsafe fn change_item(
    library: &libloading::Library,
    ugc: *mut c_void,
    utils: *mut c_void,
    id: u64,
    action: WorkshopChange,
) -> Result<(), String> {
    let (symbol, callback): (&[u8], i32) = match action {
        WorkshopChange::Subscribe(_) => (b"SteamAPI_ISteamUGC_SubscribeItem", 1313),
        WorkshopChange::Unsubscribe(_) => (b"SteamAPI_ISteamUGC_UnsubscribeItem", 1315),
    };
    #[repr(C)]
    #[derive(Default)]
    struct SubscriptionResult {
        result: i32,
        published_file_id: u64,
    }
    type ChangeItem = unsafe extern "C" fn(*mut c_void, u64) -> u64;
    const MISSING: &str = "MOD_UNSUPPORTED: 缺少 Steam 订阅接口";
    const FAILURE: &str = "MOD_IO: Steam 未返回成功的订阅变更结果";
    let send = library.get::<ChangeItem>(symbol).map_err(|_| MISSING)?;
    let call = send(ugc, id);
    let mut response = SubscriptionResult::default();
    wait_workshop_result(library, utils, call, callback, &mut response, FAILURE)?;
    if response.result != 1 || response.published_file_id != id {
        return Err(FAILURE.into());
    }
    Ok(())
}

/// 调用方须保证回调编号、Windows ABI 和传入结果结构匹配，超时后由调用方释放查询。
#[cfg(target_os = "windows")]
pub(super) unsafe fn wait_workshop_result<T>(
    library: &libloading::Library,
    utils: *mut c_void,
    call: u64,
    callback: i32,
    response: &mut T,
    failure: &str,
) -> Result<(), String> {
    type Completed = unsafe extern "C" fn(*mut c_void, u64, *mut bool) -> bool;
    type GetResult =
        unsafe extern "C" fn(*mut c_void, u64, *mut c_void, i32, i32, *mut bool) -> bool;
    const MISSING: &str = "MOD_UNSUPPORTED: 缺少 Steam 回执接口";
    let completed = library
        .get::<Completed>(b"SteamAPI_ISteamUtils_IsAPICallCompleted")
        .map_err(|_| MISSING)?;
    let get = library
        .get::<GetResult>(b"SteamAPI_ISteamUtils_GetAPICallResult")
        .map_err(|_| MISSING)?;
    let callbacks = library
        .get::<RunCallbacksFn>(b"SteamAPI_RunCallbacks")
        .map_err(|_| MISSING)?;
    if call == 0 {
        return Err(failure.into());
    }
    let start = std::time::Instant::now();
    let mut failed = false;
    while !completed(utils, call, &mut failed) {
        if start.elapsed() >= std::time::Duration::from_secs(15) {
            return Err(failure.into());
        }
        callbacks();
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    if failed
        || !get(
            utils,
            call,
            std::ptr::from_mut(response).cast(),
            std::mem::size_of::<T>() as i32,
            callback,
            &mut failed,
        )
        || failed
    {
        return Err(failure.into());
    }
    Ok(())
}

#[cfg(all(test, target_os = "windows"))]
#[test]
fn subscribe_allows_empty_lists_and_requires_success() {
    let mut ids = vec![];
    let add = WorkshopChange::Subscribe(42);
    assert!(update_subscriptions(&mut ids, add, |_| Err("failed".into())).is_err());
    assert!(ids.is_empty());
    update_subscriptions(&mut ids, add, |id| {
        assert_eq!(id, 42);
        Ok(())
    })
    .unwrap();
    update_subscriptions(&mut ids, add, |_| panic!()).unwrap();
    assert_eq!(ids, [42]);
}

#[cfg(all(test, target_os = "windows"))]
#[test]
fn unsubscribe_requires_membership_and_success() {
    let mut ids = vec![11, 22];
    assert!(update_subscriptions(&mut ids, WorkshopChange::Unsubscribe(33), |_| panic!()).is_err());
    assert!(
        update_subscriptions(&mut ids, WorkshopChange::Unsubscribe(11), |_| Err(
            "failed".into()
        ))
        .is_err()
    );
    assert_eq!(ids, [11, 22]);
    update_subscriptions(&mut ids, WorkshopChange::Unsubscribe(11), |_| Ok(())).unwrap();
    assert_eq!(ids, [22]);
}

#[cfg(all(test, target_os = "windows"))]
#[test]
#[ignore = "需要 Steam 登录并拥有 HOI4"]
fn live_workshop_subscriptions() {
    let ids = workshop_subscriptions(394360, None).unwrap();
    assert!(ids.iter().all(|id| id.parse::<u64>().is_ok()));
    assert_eq!(
        ids.iter().collect::<std::collections::HashSet<_>>().len(),
        ids.len()
    );
}

/// 取票。失败一律报 `ACCOUNT_UNSUPPORTED`，消息写明缺什么。
pub fn acquire_ticket(app_id_override: u32) -> Result<SteamTicket, AccountError> {
    let library_path = resolve_library_path().ok_or_else(|| {
        AccountError::new(
            AccountErrorKind::Unsupported,
            "缺少 steam_api64.dll：安装包不完整，或用 MEETSTAR_STEAM_DLL 指定路径",
        )
    })?;

    if !is_steam_running() {
        return Err(AccountError::new(
            AccountErrorKind::Unsupported,
            "Steam 客户端未运行：先启动并登录 Steam",
        ));
    }

    let guard = STEAM_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let _guard = guard;

    let api = load_api(&library_path)?;

    let (app_id, source) = resolve_app_id(app_id_override);
    if app_id > 0 {
        // Steamworks 在 Init 之前读该环境变量决定 AppId；否则回落到 steam_appid.txt
        std::env::set_var("SteamAppId", app_id.to_string());
        std::env::set_var("SteamGameId", app_id.to_string());
    }

    let initialized = unsafe { (api.init)() };
    if initialized == 0 {
        return Err(AccountError::new(
            AccountErrorKind::Unsupported,
            format!(
                "Steamworks 初始化失败（AppId 来源：{source}）：需要一个当前账号拥有的 Paradox 游戏 AppId，或在 exe 同目录放 steam_appid.txt"
            ),
        ));
    }

    let app_id = effective_app_id(&api, app_id);
    let result = take_ticket(&api);
    // 关闭后 SteamUtils 不再可用，实际 AppId 必须在关闭前读取
    unsafe { (api.shutdown)() };

    result.map(|ticket_hex| SteamTicket { app_id, ticket_hex })
}

/// Init 后从 SteamUtils 读实际生效的 AppId（环境变量覆盖失败时与传入值不同）。
fn effective_app_id(api: &SteamworksApi, fallback: u32) -> u32 {
    let utils = unsafe { (api.steam_utils)() };
    if utils.is_null() {
        return fallback;
    }
    let app_id = unsafe { (api.utils_get_app_id)(utils) };
    if app_id > 0 {
        app_id
    } else {
        fallback
    }
}

/// 取票主体：等 logged-on → GetAuthSessionTicket → hex。失败语义见各分支。
fn take_ticket(api: &SteamworksApi) -> Result<String, AccountError> {
    let user = unsafe { (api.steam_user)() };
    if user.is_null() {
        return Err(AccountError::new(
            AccountErrorKind::Unsupported,
            "Steamworks 初始化后拿不到 SteamUser 接口（steam_api64.dll 版本不兼容）",
        ));
    }

    // Init 成功只代表 SDK 已加载：刚启动的 Steam 客户端可能还没进入 logged-on 状态，
    // 这时立刻取票会拿到 0 字节。等一小会儿并泵回调。
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
    while unsafe { (api.user_b_logged_on)(user) } == 0 && std::time::Instant::now() < deadline {
        unsafe { (api.run_callbacks)() };
        std::thread::sleep(std::time::Duration::from_millis(50));
    }

    let mut buffer = [0u8; 4096];
    let mut written: u32 = 0;
    // 空 identity 表示旧式 AuthSessionTicket（greenworks/官方启动器同路径）
    let handle = unsafe {
        (api.user_get_auth_session_ticket)(
            user,
            buffer.as_mut_ptr(),
            buffer.len() as i32,
            &mut written,
            std::ptr::null(),
        )
    };
    if written == 0 || handle == 0xFFFFFFFF {
        let logged_on = unsafe { (api.user_b_logged_on)(user) };
        return Err(AccountError::new(
            AccountErrorKind::Unsupported,
            format!(
                "Steam 拒绝签发会话票据（loggedOn={logged_on}）：确认 Steam 已登录且当前账号拥有该 AppId"
            ),
        ));
    }

    Ok(hex_lower(&buffer[..written as usize]))
}

fn load_api(library_path: &Path) -> Result<SteamworksApi, AccountError> {
    // libloading 的 Library 持有句柄，句柄释放即卸载 DLL；函数指针是裸地址，
    // 不依赖句柄生命周期。句柄 Box::leak 保活：Steamworks 注册了线程局部状态，
    // 进程退出时由系统统一回收，重复取票时导出地址不变。
    let library = unsafe {
        libloading::Library::new(library_path).map_err(|error| {
            AccountError::new(
                AccountErrorKind::Unsupported,
                format!("steam_api64.dll 加载失败：{error}"),
            )
        })?
    };

    fn symbol<T: Copy>(library: &libloading::Library, name: &str) -> Result<T, AccountError> {
        unsafe {
            library
                .get::<T>(name.as_bytes())
                .map(|value| *value)
                .map_err(|error| {
                    AccountError::new(
                        AccountErrorKind::Unsupported,
                        format!("steam_api64.dll 缺少导出 {name}：{error}"),
                    )
                })
        }
    }

    let library = Box::leak(Box::new(library));
    Ok(SteamworksApi {
        init: symbol::<InitFn>(library, "SteamAPI_Init")?,
        shutdown: symbol::<ShutdownFn>(library, "SteamAPI_Shutdown")?,
        run_callbacks: symbol::<RunCallbacksFn>(library, "SteamAPI_RunCallbacks")?,
        steam_user: symbol::<GetUserFn>(library, "SteamAPI_SteamUser_v021")?,
        steam_utils: symbol::<GetUtilsFn>(library, "SteamAPI_SteamUtils_v010")?,
        user_b_logged_on: symbol::<UserBLoggedOnFn>(library, "SteamAPI_ISteamUser_BLoggedOn")?,
        user_get_auth_session_ticket: symbol::<UserGetAuthSessionTicketFn>(
            library,
            "SteamAPI_ISteamUser_GetAuthSessionTicket",
        )?,
        utils_get_app_id: symbol::<UtilsGetAppIdFn>(library, "SteamAPI_ISteamUtils_GetAppID")?,
    })
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut hex = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        hex.push_str(&format!("{byte:02x}"));
    }
    hex
}

// ---------- 测试 ----------

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest(app_id: u32, name: &str, updated: u64) -> String {
        format!(
            "\"AppState\"\n{{\n\t\"appid\"\t\t\"{app_id}\"\n\t\"name\"\t\t\"{name}\"\n\t\"installdir\"\t\t\"{name}\"\n\t\"LastUpdated\"\t\t\"{updated}\"\n}}\n"
        )
    }

    /// 只返还根目录有 launcher-settings.json 的游戏：没这份文件的 Steam 应用不是 Paradox 游戏。
    #[test]
    fn only_returns_games_with_launcher_settings() {
        let root = tempfile::tempdir().unwrap();
        let steam_apps = root.path().join("steamapps");
        fs::create_dir_all(&steam_apps).unwrap();
        fs::write(
            steam_apps.join("appmanifest_394360.acf"),
            manifest(394360, "Hearts of Iron IV", 1_700_000_000),
        )
        .unwrap();
        let game_dir = steam_apps.join("common").join("Hearts of Iron IV");
        fs::create_dir_all(&game_dir).unwrap();
        fs::write(game_dir.join("launcher-settings.json"), "{}").unwrap();

        // Paradox 发行但没有启动器入口文件的游戏，不认
        fs::write(
            steam_apps.join("appmanifest_2527500.acf"),
            manifest(2527500, "MiSide", 1_792_586_251),
        )
        .unwrap();

        let games = find_paradox_games_in(&[root.path().to_path_buf()]);
        assert_eq!(games.len(), 1);
        assert_eq!(games[0].app_id, 394360);
        assert_eq!(games[0].name, "Hearts of Iron IV");
        assert_eq!(games[0].install_dir, "Hearts of Iron IV");
    }

    /// 副库命中且按 LastUpdated 倒序。
    #[test]
    fn reads_secondary_library_and_deduplicates() {
        let root = tempfile::tempdir().unwrap();
        let secondary = root.path().join("library2");
        for (library, app_id, name, updated) in [
            (
                root.path().to_path_buf(),
                394360u32,
                "Hearts of Iron IV",
                1_700_000_000u64,
            ),
            (
                secondary.clone(),
                236850,
                "Europa Universalis IV",
                1_800_000_000,
            ),
        ] {
            let steam_apps = library.join("steamapps");
            fs::create_dir_all(&steam_apps).unwrap();
            fs::write(
                steam_apps.join(format!("appmanifest_{app_id}.acf")),
                manifest(app_id, name, updated),
            )
            .unwrap();
            let game_dir = steam_apps.join("common").join(name);
            fs::create_dir_all(&game_dir).unwrap();
            fs::write(game_dir.join("launcher-settings.json"), "{}").unwrap();
        }

        let root_path = root.path().to_path_buf();
        let games = find_paradox_games_in(&[root_path.clone(), secondary, root_path]);
        assert_eq!(
            games.iter().map(|g| g.app_id).collect::<Vec<_>>(),
            [236850, 394360]
        );
    }

    #[test]
    fn missing_library_returns_empty() {
        let root = tempfile::tempdir().unwrap();
        let missing = root.path().join("nope");
        assert!(find_paradox_games_in(&[missing]).is_empty());
    }

    #[test]
    fn resolve_app_id_prefers_explicit_value() {
        let (app_id, source) = resolve_app_id(730);
        assert_eq!(app_id, 730);
        assert_eq!(source, "explicit");
    }
}
