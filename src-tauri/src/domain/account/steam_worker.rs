//! Windows 的 Steamworks 调用按请求隔离。Steam 会跟踪初始化 SDK 的进程，
//! 即使调用 Shutdown 仍可能等到进程退出才解除跟踪。
//! 工作进程只处理一条请求，标准流只传协议数据，禁止记录原文和绑定票据。

use super::errors::{AccountError, AccountErrorKind};
use super::{steam, workshop, WorkshopChange};
use crate::domain::mods::online::{WorkshopPage, WorkshopSort};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::io::{Read, Write};
use std::os::windows::io::AsRawHandle;
use std::os::windows::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const MODE: &str = "MSL_STEAM_WORKER";
const IO_ERROR: &str = "MOD_IO: Steam 工作进程通信失败";
const MAX_REQUEST: u64 = 4096;
const MAX_RESPONSE: u64 = 16 * 1024 * 1024;
static SERIAL: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize)]
enum Request {
    Subscriptions(u32, Option<WorkshopChange>),
    Search(u32, String, WorkshopSort, u32, String),
    Ticket(u32),
    Achievements(u32, u32),
}

/// 内部工作模式下，无论请求是否有效都返回 true，防止误启动第二个窗口。
pub(crate) fn run_if_requested() -> bool {
    if std::env::var_os(MODE).as_deref() != Some(std::ffi::OsStr::new("1")) {
        return false;
    }
    std::env::remove_var(MODE);
    // 绑定票据只允许进入管道，拒绝控制台或直接重定向至文件。
    use windows_sys::Win32::Storage::FileSystem::{GetFileType, FILE_TYPE_PIPE};
    for handle in [
        std::io::stdin().as_raw_handle(),
        std::io::stdout().as_raw_handle(),
    ] {
        if unsafe { GetFileType(handle) } != FILE_TYPE_PIPE {
            return true;
        }
    }
    let input = std::io::stdin().lock().take(MAX_REQUEST);
    let Ok(request) = serde_json::from_reader::<_, Request>(input) else {
        return true;
    };
    let output = std::io::stdout().lock();
    let result = match request {
        Request::Subscriptions(id, change) => {
            serde_json::to_writer(output, &steam::workshop_subscriptions(id, change))
        }
        Request::Search(id, query, sort, page, tag) => {
            serde_json::to_writer(output, &workshop::search(id, &query, sort, page, &tag))
        }
        Request::Achievements(id, user) => {
            serde_json::to_writer(output, &read_achievements(id, user))
        }
        Request::Ticket(id) => {
            let ticket = steam::acquire_ticket(id).map_err(|error| error.message);
            serde_json::to_writer(output, &ticket)
        }
    };
    if result.is_err() {
        std::process::exit(1);
    }
    true
}

fn invoke<T: DeserializeOwned>(request: Request) -> Result<T, String> {
    let _guard = SERIAL.lock().unwrap_or_else(|error| error.into_inner());
    let input = serde_json::to_vec(&request).map_err(|_| IO_ERROR)?;
    if input.len() as u64 >= MAX_REQUEST {
        return Err(IO_ERROR.into());
    }
    let mut child = Command::new(std::env::current_exe().map_err(|_| IO_ERROR)?)
        .env(MODE, "1")
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| IO_ERROR)?;
    // 订阅变更可能先校验条目再等待变更回执，两次 SDK 等待分别上限 15 秒。
    let bytes = exchange(&mut child, input, Duration::from_secs(40))?;
    serde_json::from_slice::<Result<T, String>>(&bytes).map_err(|_| IO_ERROR)?
}

fn exchange(child: &mut Child, input: Vec<u8>, timeout: Duration) -> Result<Vec<u8>, String> {
    let mut writer = child.stdin.take().ok_or(IO_ERROR)?;
    let reader = child.stdout.take().ok_or(IO_ERROR)?;
    // 工坊结果可超过管道容量。并行收发，避免等待进程结束时卡在写满的管道。
    let transfer = std::thread::spawn(move || {
        writer.write_all(&input)?;
        drop(writer);
        let mut bytes = Vec::new();
        reader.take(MAX_RESPONSE + 1).read_to_end(&mut bytes)?;
        Ok::<_, std::io::Error>(bytes)
    });
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => return Err(IO_ERROR.into()),
            Ok(None) if start.elapsed() < timeout => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(IO_ERROR.into());
            }
        }
    }
    let bytes = transfer
        .join()
        .map_err(|_| IO_ERROR)?
        .map_err(|_| IO_ERROR)?;
    if bytes.len() as u64 > MAX_RESPONSE {
        return Err(IO_ERROR.into());
    }
    Ok(bytes)
}

/// 查询或修改一条订阅。失败时由调用方重新同步，禁止自动重放写请求。
pub(super) fn subscriptions(
    id: u32,
    change: Option<WorkshopChange>,
) -> Result<Vec<String>, String> {
    invoke(Request::Subscriptions(id, change))
}

/// 请求当前账号可见的工坊页，失败时保留原有页面重试入口。
pub(super) fn search(
    id: u32,
    query: &str,
    sort: WorkshopSort,
    page: u32,
    tag: &str,
) -> Result<WorkshopPage, String> {
    invoke(Request::Search(id, query.into(), sort, page, tag.into()))
}

/// 绑定票据只在内存中传递，取票失败时按原有账户错误码回报。
pub(super) fn ticket(id: u32) -> Result<steam::SteamTicket, AccountError> {
    invoke(Request::Ticket(id))
        .map_err(|message| AccountError::new(AccountErrorKind::Unsupported, message))
}

#[cfg(test)]
mod tests {
    use super::*;

    // 用测试程序自身替代 Steam，避免测试依赖客户端或触发订阅操作。
    #[test]
    fn pipe_fixture() {
        match std::env::var("MSL_PIPE_FIXTURE").as_deref() {
            Ok("large") => std::io::stdout()
                .write_all(&vec![b'x'; 256 * 1024])
                .unwrap(),
            Ok("failure") => std::process::exit(7),
            Ok("sleep") => std::thread::sleep(Duration::from_secs(10)),
            _ => {}
        }
    }

    fn fixture(mode: &str) -> Child {
        Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "domain::account::steam_worker::tests::pipe_fixture",
                "--nocapture",
            ])
            .env("MSL_PIPE_FIXTURE", mode)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap()
    }

    #[test]
    fn reads_more_than_pipe_capacity() {
        let mut child = fixture("large");
        let bytes = exchange(&mut child, vec![], Duration::from_secs(5)).unwrap();
        assert!(bytes.len() >= 256 * 1024);
        assert!(child.try_wait().unwrap().unwrap().success());
    }

    #[test]
    fn failed_worker_is_reported() {
        let mut child = fixture("failure");
        assert!(exchange(&mut child, vec![], Duration::from_secs(5)).is_err());
        assert_eq!(child.try_wait().unwrap().unwrap().code(), Some(7));
    }

    #[test]
    fn timeout_reaps_worker() {
        let mut child = fixture("sleep");
        assert!(exchange(&mut child, vec![], Duration::from_millis(100)).is_err());
        assert!(!child.try_wait().unwrap().unwrap().success());
    }
}

/// 只在游戏启动时捕获当前用户编号，读取失败时跳过该局同步。
pub(crate) fn active_user() -> Option<u32> {
    let key = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey(r"Software\Valve\Steam\ActiveProcess")
        .ok()?;
    key.get_value::<u32, _>("ActiveUser")
        .ok()
        .filter(|id| *id != 0)
}

/// 登录账号变化时拒绝归档，避免将其他用户的成就计入本局。
pub(crate) fn achievements(
    id: u32,
    user: u32,
) -> Result<Vec<crate::domain::sessions::Achievement>, String> {
    if active_user() != Some(user) {
        return Err("Steam 账号已变化".into());
    }
    let result = invoke(Request::Achievements(id, user))?;
    if active_user() != Some(user) {
        return Err("Steam 账号已变化".into());
    }
    Ok(result)
}

fn read_achievements(
    id: u32,
    user: u32,
) -> Result<Vec<crate::domain::sessions::Achievement>, String> {
    use std::ffi::{c_char, c_void, CStr};
    type Ptr = *mut c_void;
    type Text = *const c_char;
    const ERROR: &str = "Steam 成就数据不可用";
    // SDK 的 UserStatsReceived_t 在 Windows 使用 8 字节对齐，CSteamID 内部按字节打包。
    #[repr(C)]
    #[derive(Default)]
    struct Received {
        game: u64,
        result: i32,
        account: [u8; 8],
    }
    steam::with_workshop(id, |lib, _, utils| unsafe {
        macro_rules! api {
            ($key:literal,$ty:ty) => {
                lib.get::<$ty>($key).map_err(|_| ERROR)?
            };
        }
        let stats = api!(
            b"SteamAPI_SteamUserStats_v012",
            unsafe extern "C" fn() -> Ptr
        )();
        let current = api!(b"SteamAPI_SteamUser_v021", unsafe extern "C" fn() -> Ptr)();
        if stats.is_null() || current.is_null() {
            return Err(ERROR.into());
        }
        let steam_id = api!(
            b"SteamAPI_ISteamUser_GetSteamID",
            unsafe extern "C" fn(Ptr) -> u64
        )(current);
        if steam_id as u32 != user {
            return Err(ERROR.into());
        }
        let call = api!(
            b"SteamAPI_ISteamUserStats_RequestUserStats",
            unsafe extern "C" fn(Ptr, u64) -> u64
        )(stats, steam_id);
        let mut received = Received::default();
        steam::wait_workshop_result(lib, utils, call, 1101, &mut received, ERROR)?;
        if received.result != 1
            || received.game != u64::from(id)
            || u64::from_le_bytes(received.account) != steam_id
        {
            return Err(ERROR.into());
        }
        let count = api!(
            b"SteamAPI_ISteamUserStats_GetNumAchievements",
            unsafe extern "C" fn(Ptr) -> u32
        )(stats);
        let name = api!(
            b"SteamAPI_ISteamUserStats_GetAchievementName",
            unsafe extern "C" fn(Ptr, u32) -> Text
        );
        let read = api!(
            b"SteamAPI_ISteamUserStats_GetUserAchievementAndUnlockTime",
            unsafe extern "C" fn(Ptr, u64, Text, *mut bool, *mut u32) -> bool
        );
        let label = api!(
            b"SteamAPI_ISteamUserStats_GetAchievementDisplayAttribute",
            unsafe extern "C" fn(Ptr, Text, Text) -> Text
        );
        let mut items = vec![];
        for index in 0..count {
            let key = name(stats, index);
            let (mut earned, mut time) = (false, 0);
            if key.is_null() || !read(stats, steam_id, key, &mut earned, &mut time) {
                return Err(ERROR.into());
            }
            if !earned {
                continue;
            }
            let id = CStr::from_ptr(key).to_string_lossy().into_owned();
            let text = label(stats, key, c"name".as_ptr());
            let title = if text.is_null() {
                id.clone()
            } else {
                CStr::from_ptr(text).to_string_lossy().into_owned()
            };
            items.push(crate::domain::sessions::Achievement {
                id,
                title,
                unlocked_at: i64::from(time) * 1000,
            });
        }
        Ok(items)
    })
}
