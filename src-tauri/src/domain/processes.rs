//! 外部游戏观测。Windows 先按文件名过滤，再查询映像路径；macOS 通过 libproc 读取路径。
//! 仅完整路径匹配可新增记录。进程仍在、权限暂缺时保留该 PID 上一次确认的路径。

use super::launcher::process_path;
use std::{
    collections::{HashMap, HashSet},
    io,
    path::{Path, PathBuf},
};

type Images = HashMap<u32, PathBuf>;
#[derive(Default)]
pub(crate) struct Processes {
    images: Images,
}

impl Processes {
    /// 整表枚举失败时保留上次结果，调用方记录错误。
    pub(crate) fn refresh(&mut self, paths: &HashSet<PathBuf>) -> io::Result<()> {
        let mut next = Images::new();
        if !paths.is_empty() {
            enumerate(paths, |pid, path| {
                if pid == std::process::id() {
                    return;
                }
                let image = path
                    .map(|p| process_path(&p))
                    .or_else(|| self.images.get(&pid).cloned());
                if let Some(path) = image.filter(|p| paths.contains(p)) {
                    next.insert(pid, path);
                }
            })?;
        }
        self.images = next;
        Ok(())
    }
    /// 排除本次会话的子进程，多个外部实例共享同一条目。
    pub(crate) fn external(&self, owned: &HashMap<PathBuf, u32>) -> HashSet<&PathBuf> {
        self.images
            .iter()
            .filter_map(|(pid, path)| (owned.get(path) != Some(pid)).then_some(path))
            .collect()
    }
}

/// 启动前独立采样，避免两个定时快照之间重复启动。
pub(crate) fn running(path: &Path) -> io::Result<bool> {
    let mut found = false;
    let mut denied = false;
    enumerate(&HashSet::from([path.to_owned()]), |pid, image| {
        if pid == std::process::id() {
            return;
        }
        match image {
            Some(p) => found |= process_path(&p) == path,
            None => denied = true,
        }
    })?;
    if !found && denied && cfg!(windows) {
        return Err(io::Error::from(io::ErrorKind::PermissionDenied));
    }
    Ok(found)
}

#[cfg(windows)]
fn enumerate(
    paths: &HashSet<PathBuf>,
    mut visit: impl FnMut(u32, Option<PathBuf>),
) -> io::Result<()> {
    use std::{
        ffi::OsString,
        os::windows::{
            ffi::OsStringExt,
            io::{FromRawHandle, OwnedHandle},
        },
    };
    use windows_sys::Win32::{
        Foundation::{ERROR_INVALID_PARAMETER, ERROR_NO_MORE_FILES, INVALID_HANDLE_VALUE},
        System::{Diagnostics::ToolHelp::*, Threading::*},
    };
    let names: HashSet<_> = paths
        .iter()
        .filter_map(|p| p.file_name())
        .map(|n| n.to_string_lossy().to_lowercase())
        .collect();
    let mut buffer = vec![0u16; 32768];
    unsafe {
        let handle = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if handle == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error());
        }
        let _snapshot = OwnedHandle::from_raw_handle(handle);
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut ok = Process32FirstW(handle, &mut entry);
        while ok != 0 {
            let end = entry
                .szExeFile
                .iter()
                .position(|x| *x == 0)
                .unwrap_or(entry.szExeFile.len());
            if names.contains(&String::from_utf16_lossy(&entry.szExeFile[..end]).to_lowercase()) {
                let pid = entry.th32ProcessID;
                let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
                if process.is_null() {
                    if io::Error::last_os_error().raw_os_error()
                        != Some(ERROR_INVALID_PARAMETER as i32)
                    {
                        visit(pid, None)
                    }
                } else {
                    let _owner = OwnedHandle::from_raw_handle(process);
                    let mut length = buffer.len() as u32;
                    let read =
                        QueryFullProcessImageNameW(process, 0, buffer.as_mut_ptr(), &mut length);
                    visit(
                        pid,
                        (read != 0).then(|| {
                            PathBuf::from(OsString::from_wide(&buffer[..length as usize]))
                        }),
                    );
                }
            }
            ok = Process32NextW(handle, &mut entry);
        }
        let error = io::Error::last_os_error();
        if error.raw_os_error() != Some(ERROR_NO_MORE_FILES as i32) {
            return Err(error);
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn enumerate(
    paths: &HashSet<PathBuf>,
    mut visit: impl FnMut(u32, Option<PathBuf>),
) -> io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    let names: HashSet<_> = paths.iter().filter_map(|p| p.file_name()).collect();
    unsafe {
        let count = libc::proc_listallpids(std::ptr::null_mut(), 0);
        if count <= 0 {
            return Err(io::Error::last_os_error());
        }
        let mut pids = vec![0i32; count as usize + 128];
        let used = libc::proc_listallpids(pids.as_mut_ptr().cast(), (pids.len() * 4) as i32);
        if used <= 0 || used as usize >= pids.len() {
            return Err(io::Error::other("无法完整读取进程表"));
        }
        let mut bytes = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
        for &pid in &pids[..used as usize] {
            let len = libc::proc_pidpath(pid, bytes.as_mut_ptr().cast(), bytes.len() as u32);
            if len <= 0 {
                visit(pid as u32, None);
                continue;
            }
            let path = Path::new(std::ffi::OsStr::from_bytes(&bytes[..len as usize]));
            if path.file_name().is_some_and(|n| names.contains(n)) {
                visit(pid as u32, Some(path.to_owned()))
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn separate_matching_external_instances() {
        let path = PathBuf::from("one/game");
        let other = PathBuf::from("two/game");
        let mut processes = Processes {
            images: HashMap::from([(10, path.clone()), (11, path.clone())]),
        };
        let owned = HashMap::from([(path.clone(), 10)]);
        assert!(processes.external(&owned).contains(&path));
        assert!(!processes.external(&owned).contains(&other));
        processes.images.remove(&11);
        assert!(processes.external(&owned).is_empty());
    }
}
