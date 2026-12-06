//! 日志落盘与轮转。
//!
//! 全局文件句柄惰性打开，单行 `write` 后立即 `flush`，崩溃时已写行不丢。
//! 轮转与保留策略是纯函数 `rotate_if_needed`，单测覆盖阈值与第 11 份删除。
//! 落盘阈值由用户设置（`appearance.json` 的 `logLevel`）决定，见 [`set_min_level`]。

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::Mutex;

/// 日志级别：按严重程度递增，前端查看器按此着色。
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum LogLevel {
    Debug,
    Info,
    Warn,
    Error,
}

impl LogLevel {
    /// 落盘与事件载荷使用的级别名。
    pub fn as_str(self) -> &'static str {
        match self {
            LogLevel::Debug => "DEBUG",
            LogLevel::Info => "INFO",
            LogLevel::Warn => "WARN",
            LogLevel::Error => "ERROR",
        }
    }

    /// 级别在枚举里的序号；持久化与原子阈值比较都用它。
    pub fn index(self) -> u8 {
        match self {
            LogLevel::Debug => 0,
            LogLevel::Info => 1,
            LogLevel::Warn => 2,
            LogLevel::Error => 3,
        }
    }

    /// 由序列号还原；越界回落 [`LogLevel::Info`]，与设置里的归一化守卫保持一致。
    pub fn from_index(value: u8) -> Self {
        match value {
            0 => LogLevel::Debug,
            2 => LogLevel::Warn,
            3 => LogLevel::Error,
            _ => LogLevel::Info,
        }
    }

    /// 解析设置值与配置文件里的字符串；不认识的值返回 `None`。
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "debug" => Some(LogLevel::Debug),
            "info" => Some(LogLevel::Info),
            "warn" => Some(LogLevel::Warn),
            "error" => Some(LogLevel::Error),
            _ => None,
        }
    }
}

/// 当前落盘阈值；低于它的行直接丢弃（`log` crate 的 `enabled` 与写盘共用同一判据）。
static MIN_LEVEL: AtomicU8 = AtomicU8::new(1);

/// 设置落盘阈值；改完立即生效，不必重启。
pub fn set_min_level(level: LogLevel) {
    MIN_LEVEL.store(level.index(), Ordering::Relaxed);
}

/// 当前落盘阈值。
pub fn min_level() -> LogLevel {
    LogLevel::from_index(MIN_LEVEL.load(Ordering::Relaxed))
}

/// 该级别是否达阈值；调用方在拼接消息前先问一次，省掉无谓的格式化。
pub fn is_enabled(level: LogLevel) -> bool {
    level.index() >= MIN_LEVEL.load(Ordering::Relaxed)
}

/// 单文件上限 5 MiB，保留最近 10 份轮转产物。
pub const MAX_LOG_BYTES: u64 = 5 * 1024 * 1024;
pub const MAX_ROTATED_FILES: usize = 10;

static LOG_FILE: Mutex<Option<File>> = Mutex::new(None);
static LOG_DIR: Mutex<Option<PathBuf>> = Mutex::new(None);

/// 数据目录下的 `logs/`；目录解析缓存一次，避免每行重复环境变量读取。
pub fn log_dir() -> PathBuf {
    let mut guard = LOG_DIR.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(dir) = guard.as_ref() {
        return dir.clone();
    }
    let dir = crate::domain::config::default_directory().join("logs");
    let _ = fs::create_dir_all(&dir);
    *guard = Some(dir.clone());
    dir
}

/// 当前日志文件路径。
pub fn log_file_path() -> PathBuf {
    log_dir().join("host.log")
}

/// 追加一行；文件未打开时惰性打开，打开失败时降级为 stderr 输出。
///
/// 未达阈值直接返回，stderr 也不回显——设置里关到 INFO 后仍刷 DEBUG 屏幕，
/// 那就等于没关。
pub fn append_line(level: LogLevel, tag: &str, message: &str) {
    if !is_enabled(level) {
        return;
    }
    let line = format!(
        "{} [{}] [{}] {}",
        chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f"),
        level.as_str(),
        tag,
        message
    );
    write_line(&line);
    eprintln!("{line}");
}

fn write_line(line: &str) {
    let Ok(mut guard) = LOG_FILE.lock() else {
        return;
    };
    if guard.is_none() {
        let path = log_file_path();
        *guard = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .ok();
    }
    if let Some(file) = guard.as_mut() {
        if writeln!(file, "{line}").is_ok() {
            let _ = file.flush();
        }
    }
    drop(guard);
    rotate_if_needed(&log_file_path(), MAX_LOG_BYTES, MAX_ROTATED_FILES);
}

/// 把 OS 缓存刷到磁盘；退出路径调用。
pub fn flush() {
    let Ok(mut guard) = LOG_FILE.lock() else {
        return;
    };
    if let Some(file) = guard.as_mut() {
        let _ = file.flush();
        let _ = file.sync_all();
    }
}

/// 轮转判定：当前文件达到阈值时带时间戳重命名，并删除超出保留数的旧文件。
/// 纯文件操作，无输入参数之外的状态；单测用临时目录验证。
pub fn rotate_if_needed(path: &Path, max_bytes: u64, keep: usize) {
    let Ok(metadata) = fs::metadata(path) else {
        return;
    };
    if metadata.len() < max_bytes {
        return;
    }
    let Some(parent) = path.parent() else {
        return;
    };
    let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
        return;
    };
    let extension = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| format!(".{s}"))
        .unwrap_or_default();
    let timestamp = chrono::Local::now().format("%Y%m%d-%H%M%S-%3f");
    let rotated = parent.join(format!("{stem}.{timestamp}{extension}"));
    if fs::rename(path, &rotated).is_err() {
        return;
    }
    // 轮转后旧句柄仍指向被改名的文件，丢弃句柄，下次写重新打开 host.log
    if let Ok(mut guard) = LOG_FILE.lock() {
        *guard = None;
    }
    prune_rotated(parent, stem, extension.as_str(), keep);
}

fn prune_rotated(dir: &Path, stem: &str, extension: &str, keep: usize) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let prefix = format!("{stem}.");
    let suffix = extension;
    let mut rotated: Vec<PathBuf> = entries
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .map(|name| {
                    name.starts_with(&prefix)
                        && name.ends_with(suffix)
                        && name != format!("{stem}{suffix}")
                })
                .unwrap_or(false)
        })
        .collect();
    rotated.sort();
    let excess = rotated.len().saturating_sub(keep);
    for path in rotated.iter().take(excess) {
        let _ = fs::remove_file(path);
    }
}

/// 列出可读日志文件：当前 `host.log` 在最前，其后是轮转产物（新的在前）。
///
/// 只返回文件名，不带目录；调用方把它原样交给 [`read_log_file`] 即可。
/// 目录读不出来时返回空表——查看器据此显示「没有日志」，不用连文件名都拿不到。
pub fn list_log_files() -> Vec<String> {
    list_log_files_in(&log_dir())
}

/// [`list_log_files`] 的可测版本：目录由调用方给定，不在内部读全局路径。
fn list_log_files_in(dir: &Path) -> Vec<String> {
    let mut files = vec!["host.log".to_string()];
    let mut rotated: Vec<(std::time::SystemTime, String)> = Vec::new();

    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("log") {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            // `host.log` 是当前文件，已在首位；只收 `host.<时间戳>.log`
            if !name.starts_with("host.") || name == "host.log" {
                continue;
            }
            let at = entry
                .metadata()
                .and_then(|meta| meta.modified())
                .unwrap_or(std::time::UNIX_EPOCH);
            rotated.push((at, name.to_string()));
        }
    }

    // 轮转产物新的在前；mtime 相同（同一毫秒）时按文件名倒序，结果确定
    rotated.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    files.extend(rotated.into_iter().map(|(_, name)| name));
    files
}

/// 读取日志文件内容；路径只允许落在 `logs/` 目录内，超长时截断尾部。
/// 返回 `(内容, 是否被截断)`；路径越界返回 `LOG_READ_DENIED`。
pub fn read_log_file(name: &str) -> Result<(String, bool), String> {
    let dir = log_dir();
    let candidate = Path::new(name)
        .file_name()
        .map(|n| dir.join(n))
        .ok_or_else(|| "LOG_READ_DENIED: 非法日志文件名".to_string())?;
    let canonical_dir = dir
        .canonicalize()
        .map_err(|e| format!("LOG_READ_DENIED: {e}"))?;
    let canonical_file = candidate
        .canonicalize()
        .map_err(|e| format!("LOG_READ_DENIED: {e}"))?;
    if !canonical_file.starts_with(&canonical_dir) {
        return Err("LOG_READ_DENIED: 路径越出 logs 目录".to_string());
    }
    const MAX_READ_BYTES: u64 = 2 * 1024 * 1024;
    let metadata = fs::metadata(&canonical_file).map_err(|e| e.to_string())?;
    let (start, truncated) = if metadata.len() > MAX_READ_BYTES {
        (metadata.len() - MAX_READ_BYTES, true)
    } else {
        (0, false)
    };
    if truncated {
        use std::io::{Read, Seek, SeekFrom};
        let mut file = File::open(&canonical_file).map_err(|e| e.to_string())?;
        file.seek(SeekFrom::Start(start))
            .map_err(|e| e.to_string())?;
        let mut text = String::new();
        file.read_to_string(&mut text).map_err(|e| e.to_string())?;
        Ok((text, true))
    } else {
        let text = fs::read_to_string(&canonical_file).map_err(|e| e.to_string())?;
        Ok((text, false))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("msl-log-test-{name}"));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn no_rotation_below_threshold() {
        let dir = temp_dir("below");
        let path = dir.join("host.log");
        fs::write(&path, b"short").unwrap();
        rotate_if_needed(&path, 1024, 10);
        assert!(path.exists());
        assert_eq!(fs::read(&path).unwrap(), b"short");
    }

    #[test]
    fn rotates_at_threshold() {
        let dir = temp_dir("threshold");
        let path = dir.join("host.log");
        fs::write(&path, vec![b'x'; 64]).unwrap();
        rotate_if_needed(&path, 64, 10);
        assert!(!path.exists());
        let rotated: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().starts_with("host."))
            .collect();
        assert_eq!(rotated.len(), 1);
    }

    #[test]
    fn keeps_only_recent_files() {
        let dir = temp_dir("prune");
        for index in 0..11 {
            let mut file = File::create(dir.join(format!("host.2026-{index:02}.log"))).unwrap();
            writeln!(file, "old").unwrap();
        }
        prune_rotated(&dir, "host", ".log", 10);
        let remaining = fs::read_dir(&dir).unwrap().count();
        assert_eq!(remaining, 10);
    }

    #[test]
    fn level_names_are_stable() {
        assert_eq!(LogLevel::Debug.as_str(), "DEBUG");
        assert_eq!(LogLevel::Info.as_str(), "INFO");
        assert_eq!(LogLevel::Warn.as_str(), "WARN");
        assert_eq!(LogLevel::Error.as_str(), "ERROR");
    }

    #[test]
    fn min_level_threshold_filters_lower_levels() {
        // 阈值由全局原子量承载，测试改完必须复原，否则同进程其他用例的写盘断言会跟着变。
        let previous = min_level();
        set_min_level(LogLevel::Warn);
        assert!(!is_enabled(LogLevel::Debug));
        assert!(!is_enabled(LogLevel::Info));
        assert!(is_enabled(LogLevel::Warn));
        assert!(is_enabled(LogLevel::Error));
        set_min_level(previous);
    }

    #[test]
    fn level_parse_covers_settings_values() {
        assert_eq!(LogLevel::parse("debug"), Some(LogLevel::Debug));
        assert_eq!(LogLevel::parse("INFO"), None);
        assert_eq!(LogLevel::parse("error"), Some(LogLevel::Error));
        assert_eq!(LogLevel::parse("trace"), None);
        assert_eq!(LogLevel::from_index(9), LogLevel::Info);
    }

    #[test]
    fn list_files_puts_current_first_and_sorted_rotated() {
        let dir = temp_dir("list");
        fs::write(dir.join("host.log"), b"now").unwrap();
        fs::write(dir.join("host.20260101-000000-000.log"), b"old").unwrap();
        fs::write(dir.join("host.20260102-000000-000.log"), b"new").unwrap();
        // 与本模块无关的文件不应出现在清单里
        fs::write(dir.join("notes.txt"), b"x").unwrap();
        fs::write(dir.join("other.log"), b"y").unwrap();

        let names = list_log_files_in(&dir);
        assert_eq!(
            names,
            vec![
                "host.log".to_string(),
                "host.20260102-000000-000.log".to_string(),
                "host.20260101-000000-000.log".to_string(),
            ]
        );
    }
}
