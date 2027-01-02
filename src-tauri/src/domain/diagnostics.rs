//! 只读检查按实例合并。报告仅携带白名单检查结果，目录和系统消息不进入导出文件。
use super::{mods, runtime, steam};
use crate::bus::{
    self,
    event::{Event, DIAGNOSTICS_CHANGED},
};
use serde::Serialize;
use std::{
    collections::HashMap,
    io,
    path::Path,
    sync::{LazyLock, Mutex},
};

#[derive(Clone, Serialize)]
struct Check {
    kind: &'static str,
    state: &'static str,
    reason: &'static str,
    value: Option<u64>,
}
/// 版本号在同一实例内单调增加。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    instance_id: String,
    name: String,
    revision: u64,
    state: &'static str,
    checks: Vec<Check>,
}
static REPORTS: LazyLock<Mutex<HashMap<String, Snapshot>>> = LazyLock::new(Default::default);

/// 只使用系统错误类别，避免通过本地化文本判断原因。
pub(crate) fn reason(error: &io::Error) -> &'static str {
    #[cfg(windows)]
    if matches!(error.raw_os_error(), Some(32 | 33)) {
        return "busy";
    }
    match error.kind() {
        io::ErrorKind::NotFound => "missing",
        io::ErrorKind::PermissionDenied => "denied",
        io::ErrorKind::StorageFull => "full",
        io::ErrorKind::WouldBlock | io::ErrorKind::ResourceBusy => "busy",
        io::ErrorKind::InvalidData => "invalid",
        _ => "unknown",
    }
}
/// 保留旧错误码，文件类别与操作用于定位。
pub(crate) fn mod_error(operation: &str, error: io::Error) -> String {
    format!("MOD_IO: [{}] {operation}: {error}", reason(&error))
}
/// 不含用户名、实例名、文件路径或日志。
pub(crate) fn export(id: &str) -> Result<Vec<u8>, String> {
    let report = snapshot(id)
        .filter(|s| s.state == "done")
        .ok_or("INVALID_PARAMS: 检查未完成")?;
    serde_json::to_vec_pretty(&report.checks).map_err(|e| format!("CONFIG_IO: {e}"))
}
/// 未检查的实例返回空。
pub(crate) fn snapshot(id: &str) -> Option<Snapshot> {
    REPORTS.lock().unwrap().get(id).cloned()
}
fn publish(s: &Snapshot) {
    bus::publish(Event::host(DIAGNOSTICS_CHANGED, s));
}
/// 同一实例仅运行一次，重复请求返回当前进度。
pub(crate) fn run(item: super::library::GameItem, documents: Option<&Path>) -> Snapshot {
    let id = item.instance.instance_id;
    let mut s = {
        let mut all = REPORTS.lock().unwrap();
        let last = all.get(&id);
        if let Some(active) = last.filter(|s| s.state == "running") {
            return active.clone();
        }
        let s = Snapshot {
            instance_id: id.clone(),
            name: item.name,
            revision: last.map_or(1, |s| s.revision + 1),
            state: "running",
            checks: vec![],
        };
        all.insert(id.clone(), s.clone());
        s
    };
    publish(&s);
    let exe = Path::new(&item.executable_path);
    let mut add = |kind, state, reason, value| {
        s.checks.push(Check {
            kind,
            state,
            reason,
            value,
        })
    };
    match exe.metadata() {
        Ok(m) if m.is_file() && exe.is_absolute() => add("game", "ok", "ok", None),
        Err(e) => add("game", "error", reason(&e), None),
        _ => add("game", "error", "invalid", None),
    }
    match runtime::steam_running() {
        Ok(true) => add("steam", "ok", "ok", None),
        Ok(false) => add("steam", "warning", "offline", None),
        Err(_) => add("steam", "warning", "unknown", None),
    }
    if let Some(kind) = mods::game_kind(&item.executable_path) {
        let workshop = steam::libraries().into_iter().any(|dir| {
            dir.join("steamapps/workshop/content")
                .join(kind.app_id().to_string())
                .is_dir()
        });
        add(
            "workshop",
            if workshop { "ok" } else { "info" },
            if workshop { "ok" } else { "optional" },
            None,
        );
        if let Some(dir) = documents {
            let config = mods::game_config::source(kind, dir);
            match config.metadata() {
                Ok(m) if m.is_dir() => add("config", "ok", "ok", None),
                Ok(_) => add("config", "error", "invalid", None),
                Err(e) if e.kind() == io::ErrorKind::NotFound => {
                    add("config", "info", "optional", None)
                }
                Err(e) => add("config", "error", reason(&e), None),
            }
            match mods::preflight::launch_health(kind, dir, None) {
                Ok(h) if h.unavailable.is_empty() => add("mods", "ok", "ok", None),
                Ok(h) => add(
                    "mods",
                    "warning",
                    "unavailable",
                    Some(h.unavailable.len() as u64),
                ),
                Err(e) => add(
                    "mods",
                    "error",
                    ["denied", "invalid", "busy", "missing", "full"]
                        .into_iter()
                        .find(|key| e.starts_with(&format!("MOD_IO: [{key}]")))
                        .unwrap_or("unknown"),
                    None,
                ),
            }
        } else {
            add("config", "warning", "unknown", None)
        }
    }
    for (kind, value) in [
        ("disk", exe.parent().and_then(free_disk)),
        ("memory", super::memory::available_bytes()),
    ] {
        if let Some(bytes) = value {
            add(kind, "info", "mib", Some(bytes / 1048576))
        } else {
            add(kind, "info", "unknown", None)
        }
    }
    s.state = "done";
    s.revision += 1;
    REPORTS.lock().unwrap().insert(id, s.clone());
    publish(&s);
    s
}

#[cfg(windows)]
fn free_disk(path: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    let name: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    let mut bytes = 0;
    let ok = unsafe {
        windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(
            name.as_ptr(),
            &mut bytes,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    (ok != 0).then_some(bytes)
}
#[cfg(target_os = "macos")]
fn free_disk(path: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let name = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    unsafe {
        let mut stats: libc::statvfs = std::mem::zeroed();
        if libc::statvfs(name.as_ptr(), &mut stats) != 0 {
            return None;
        }
        Some(stats.f_bavail as u64 * stats.f_frsize as u64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[test]
    fn windows_sharing_violation_is_not_permission_denied() {
        use std::{fs, os::windows::fs::OpenOptionsExt};
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("dlc_load.json");
        let _exclusive = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .share_mode(0)
            .open(&file)
            .unwrap();
        assert_eq!(reason(&fs::read(file).unwrap_err()), "busy");
        assert_eq!(reason(&io::Error::from_raw_os_error(5)), "denied");
    }
    #[test]
    fn classified_report_has_no_identity() {
        assert_eq!(reason(&io::ErrorKind::PermissionDenied.into()), "denied");
        assert_eq!(reason(&io::ErrorKind::StorageFull.into()), "full");
        assert_eq!(reason(&io::ErrorKind::InvalidData.into()), "invalid");
        let id = "private-test-id";
        REPORTS.lock().unwrap().insert(
            id.into(),
            Snapshot {
                instance_id: id.into(),
                name: "secret".into(),
                revision: 1,
                state: "done",
                checks: vec![Check {
                    kind: "game",
                    state: "error",
                    reason: "missing",
                    value: None,
                }],
            },
        );
        let text = String::from_utf8(export(id).unwrap()).unwrap();
        assert!(text.contains("missing") && !text.contains(id) && !text.contains("secret"));
    }
}
