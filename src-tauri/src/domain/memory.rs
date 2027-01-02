//! Windows 系统内存优化。主进程只采样并等待独立授权进程，辅助入口不读取用户配置。
//! 内存列表操作依赖系统版本与令牌权限，首个失败终止序列。可用量包含其他程序的变化。

use serde::Serialize;
use std::{sync::Mutex, time::Instant};

/// 显式关闭优先于全局开启。
pub(crate) fn enabled(settings: &crate::models::MemoryOptimization, name: &str) -> bool {
    settings
        .games
        .get(name)
        .copied()
        .unwrap_or(settings.enabled)
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Status {
    Completed,
    Denied,
    Failed,
    Busy,
    #[cfg(not(windows))]
    Unsupported,
}

/// 前后采样独立，任一缺失时界面省略差值。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Report {
    status: Status,
    completed_steps: u32,
    before_bytes: Option<u64>,
    after_bytes: Option<u64>,
    elapsed_ms: u128,
}

const SUCCESS: u32 = 20;
const FIRST_FAILURE: u32 = 22;

fn steps(mut request: impl FnMut(u32) -> bool) -> u32 {
    for (index, command) in [2, 3, 4].into_iter().enumerate() {
        if !request(command) {
            return FIRST_FAILURE + index as u32;
        }
    }
    SUCCESS
}

fn execute(
    lock: &Mutex<()>,
    sample: impl Fn() -> Option<u64>,
    start: impl FnOnce() -> Result<u32, Status>,
) -> Report {
    let mut result = Report {
        status: Status::Busy,
        completed_steps: 0,
        before_bytes: None,
        after_bytes: None,
        elapsed_ms: 0,
    };
    let Ok(_guard) = lock.try_lock() else {
        return result;
    };
    let timer = Instant::now();
    result.before_bytes = sample();
    (result.status, result.completed_steps) = match start() {
        Ok(SUCCESS) => (Status::Completed, 3),
        Ok(code) if (FIRST_FAILURE..FIRST_FAILURE + 3).contains(&code) => {
            (Status::Failed, code - FIRST_FAILURE)
        }
        Ok(_) => (Status::Failed, 0),
        Err(status) => (status, 0),
    };
    result.after_bytes = sample();
    result.elapsed_ms = timer.elapsed().as_millis();
    result
}

/// 两种入口共享互斥锁，重复请求立即返回忙碌。
pub(crate) fn run() -> Report {
    static LOCK: Mutex<()> = Mutex::new(());
    #[cfg(windows)]
    return execute(&LOCK, native::available, native::start);
    #[cfg(not(windows))]
    execute(&LOCK, || None, || Err(Status::Unsupported))
}

#[cfg(windows)]
pub(crate) use native::{helper_exit_code, HELPER_ARGUMENT};

#[cfg(windows)]
mod native {
    use super::{steps, Status};
    use std::{
        mem::{size_of, zeroed},
        os::windows::{
            ffi::OsStrExt,
            io::{FromRawHandle, OwnedHandle},
        },
        ptr::{null, null_mut},
    };
    use windows_sys::Win32::{
        Foundation::{GetLastError, ERROR_CANCELLED, WAIT_OBJECT_0},
        Security::*,
        System::{
            SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
            Threading::*,
        },
        UI::Shell::*,
    };

    /// 唯一允许的辅助入口参数。
    pub(crate) const HELPER_ARGUMENT: &str = "--msl-optimize-memory";

    pub(super) fn available() -> Option<u64> {
        unsafe {
            let mut info: MEMORYSTATUSEX = zeroed();
            info.dwLength = size_of::<MEMORYSTATUSEX>() as u32;
            (GlobalMemoryStatusEx(&mut info) != 0).then_some(info.ullAvailPhys)
        }
    }

    pub(super) fn start() -> Result<u32, Status> {
        let exe = std::env::current_exe().map_err(|_| Status::Failed)?;
        let file: Vec<_> = exe.as_os_str().encode_wide().chain([0]).collect();
        let args: Vec<_> = HELPER_ARGUMENT.encode_utf16().chain([0]).collect();
        unsafe {
            let mut launch: SHELLEXECUTEINFOW = zeroed();
            launch.cbSize = size_of::<SHELLEXECUTEINFOW>() as u32;
            launch.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI;
            launch.lpVerb = windows_sys::w!("runas");
            launch.lpFile = file.as_ptr();
            launch.lpParameters = args.as_ptr();
            if ShellExecuteExW(&mut launch) == 0 {
                return Err(if GetLastError() == ERROR_CANCELLED {
                    Status::Denied
                } else {
                    Status::Failed
                });
            }
            if launch.hProcess.is_null() {
                return Err(Status::Failed);
            }
            let _process = OwnedHandle::from_raw_handle(launch.hProcess);
            let mut code = 0;
            if WaitForSingleObject(launch.hProcess, INFINITE) != WAIT_OBJECT_0
                || GetExitCodeProcess(launch.hProcess, &mut code) == 0
            {
                return Err(Status::Failed);
            }
            Ok(code)
        }
    }

    #[link(name = "ntdll")]
    extern "system" {
        fn NtSetSystemInformation(class: u32, command: *const u32, length: u32) -> i32;
    }

    /// 仅在一次性进程中启用特权。授权缺失返回 21，步骤失败返回 22 至 24。
    pub(crate) fn helper_exit_code() -> i32 {
        unsafe {
            let mut token = null_mut();
            if OpenProcessToken(
                GetCurrentProcess(),
                TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY,
                &mut token,
            ) == 0
            {
                return 21;
            }
            let _token = OwnedHandle::from_raw_handle(token);
            let mut privileges: TOKEN_PRIVILEGES = zeroed();
            privileges.PrivilegeCount = 1;
            privileges.Privileges[0].Attributes = SE_PRIVILEGE_ENABLED;
            // 调整令牌成功返回时仍可能缺少所请求的特权。
            if LookupPrivilegeValueW(
                null(),
                SE_PROF_SINGLE_PROCESS_NAME,
                &mut privileges.Privileges[0].Luid,
            ) == 0
                || AdjustTokenPrivileges(token, 0, &privileges, 0, null_mut(), null_mut()) == 0
                || GetLastError() != 0
            {
                return 21;
            }
            // SystemMemoryListInformation 要求传入一个四字节的列表操作枚举。
            steps(|command| NtSetSystemInformation(80, &command, size_of::<u32>() as u32) >= 0)
                as i32
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn defaults_and_overrides() {
        let mut config = serde_json::from_str::<crate::models::AppearanceSettings>("{}")
            .unwrap()
            .memory_optimization;
        assert!(!enabled(&config, "a"));
        config.games.insert("a".into(), true);
        assert!(enabled(&config, "a"));
        config.enabled = true;
        config.games.insert("a".into(), false);
        assert!(!enabled(&config, "a"));
        assert!(enabled(&config, "b"));
    }
    #[test]
    fn stops_at_first_error() {
        for limit in 0..=3 {
            let mut calls = vec![];
            let report = execute(
                &Mutex::new(()),
                || Some(1),
                || {
                    Ok(steps(|cmd| {
                        calls.push(cmd);
                        calls.len() <= limit
                    }))
                },
            );
            assert_eq!(calls, [2, 3, 4][..(limit + 1).min(3)]);
            assert_eq!(report.completed_steps, limit as u32);
            assert_eq!(report.status == Status::Completed, limit == 3);
        }
    }
    #[test]
    fn concurrent_denied_and_abnormal_exit() {
        let lock = Mutex::new(());
        let report = execute(
            &lock,
            || None,
            || {
                assert_eq!(
                    execute(&lock, || panic!(), || panic!()).status,
                    Status::Busy
                );
                Err(Status::Denied)
            },
        );
        assert_eq!(report.status, Status::Denied);
        assert_eq!(execute(&lock, || None, || Ok(1)).status, Status::Failed);
    }
}

/// 只读采样；平台没有对应采样接口时返回空。
pub(crate) fn available_bytes() -> Option<u64> {
    #[cfg(windows)]
    return native::available();
    #[cfg(not(windows))]
    None
}
