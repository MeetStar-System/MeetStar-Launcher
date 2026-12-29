//! 后台按本地日归档，压缩期间不持有写锁。
use super::appender::{log_dir, seal};
use chrono::{Local, NaiveDate, Timelike};
use std::{
    fs::{self, File},
    io::{self, Read},
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicU16, Ordering},
        Mutex, OnceLock,
    },
};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};
static LOCK: Mutex<()> = Mutex::new(());
static FAILED: AtomicBool = AtomicBool::new(false);
static DAYS: AtomicU16 = AtomicU16::new(0);
const MARK: &str = "MeetStar host logs v1";
fn invalid() -> io::Error {
    io::Error::other("无效日志文件")
}
fn part(name: &str) -> Option<NaiveDate> {
    let s = name.strip_prefix("host.")?.strip_suffix(".log")?;
    if !matches!(s.len(), 19 | 25)
        || !s.is_ascii()
        || !s[16..].bytes().all(|x| x.is_ascii_digit())
        || s.as_bytes()[15] != b'-'
    {
        return None;
    }
    chrono::NaiveDateTime::parse_from_str(&s[..15], "%Y%m%d-%H%M%S")
        .ok()
        .map(|v| v.date())
}
/// 限定可读取的时间戳分片。
pub(super) fn is_part(name: &str) -> bool {
    part(name).is_some()
}
fn date(name: &str) -> Option<NaiveDate> {
    let s = name.strip_prefix("host-")?.strip_suffix(".zip")?;
    let d = if let Some((d, n)) = s.split_once('.') {
        n.parse::<u32>().ok()?;
        d
    } else {
        s
    };
    NaiveDate::parse_from_str(d, "%Y-%m-%d").ok()
}
fn open(path: &Path) -> io::Result<File> {
    if !path.symlink_metadata()?.is_file() {
        return Err(invalid());
    }
    File::open(path)
}
fn archive(path: &Path) -> io::Result<ZipArchive<File>> {
    let z = ZipArchive::new(open(path)?)?;
    if z.comment() != MARK.as_bytes()
        || z.is_empty()
        || !z.file_names().all(|name| name.is_ok_and(|s| is_part(&s)))
    {
        return Err(invalid());
    }
    Ok(z)
}
fn verify(path: &Path) -> io::Result<()> {
    let mut z = archive(path)?;
    for i in 0..z.len() {
        let mut f = z.by_index(i)?;
        let size = f.size();
        if io::copy(&mut f, &mut io::sink())? != size {
            return Err(invalid());
        }
    }
    Ok(())
}
#[derive(serde::Serialize)]
struct Entry {
    name: String,
    id: String,
    day: String,
    size: u64,
    kind: &'static str,
}
fn entries(dir: &Path) -> io::Result<Vec<Entry>> {
    let mut files = vec![];
    for e in fs::read_dir(dir)? {
        let e = e?;
        let name = e.file_name().to_string_lossy().into_owned();
        if !e.file_type()?.is_file() {
            continue;
        }
        let kind = if name == "host.log" {
            "current"
        } else if is_part(&name) {
            "part"
        } else if date(&name).is_some() && archive(&e.path()).is_ok() {
            "archive"
        } else {
            continue;
        };
        let meta = e.metadata()?;
        let time = meta.modified()?;
        let size = meta.len();
        let day = date(&name)
            .or_else(|| part(&name).filter(|_| name.len() == 34))
            .unwrap_or_else(|| chrono::DateTime::<Local>::from(time).date_naive());
        let id = if kind == "current" {
            name.clone()
        } else {
            format!("{name}:{size}:{time:?}")
        };
        files.push(Entry {
            id,
            name,
            day: day.to_string(),
            size,
            kind,
        });
    }
    files.sort_by(|a, b| b.day.cmp(&a.day).then(b.name.cmp(&a.name)));
    Ok(files)
}
fn pack(dir: &Path, day: &str, parts: &[&Entry]) -> io::Result<()> {
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    let mut z = ZipWriter::new(temp.as_file_mut());
    z.set_comment(MARK)?;
    for p in parts {
        z.start_file(
            p.name.as_str(),
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated),
        )?;
        if io::copy(&mut open(&dir.join(&p.name))?, &mut z)? != p.size {
            return Err(invalid());
        }
    }
    z.finish()?.sync_all()?;
    verify(temp.path())?;
    let mut dest = dir.join(format!("host-{day}.zip"));
    let mut i = 0;
    while dest.try_exists()? {
        i += 1;
        dest = dir.join(format!("host-{day}.{i}.zip"))
    }
    temp.persist_noclobber(dest).map_err(|e| e.error)?;
    Ok(())
}
fn maintain(dir: &Path, today: NaiveDate, days: u16) -> io::Result<()> {
    let files = entries(dir)?;
    let mut groups = std::collections::BTreeMap::new();
    for p in files
        .iter()
        .filter(|f| f.kind == "part" && f.day < today.to_string())
    {
        groups.entry(&p.day).or_insert_with(Vec::new).push(p);
    }
    for (day, parts) in groups {
        let mut pending = vec![];
        for p in &parts {
            let mut found = false;
            for a in files
                .iter()
                .filter(|a| a.kind == "archive" && &a.day == day)
            {
                let mut z = archive(&dir.join(&a.name))?;
                if let Ok(mut item) = z.by_name(&p.name) {
                    let mut file = open(&dir.join(&p.name))?;
                    let mut buf = [0; 8192];
                    let mut other = [0; 8192];
                    loop {
                        let n = item.read(&mut buf)?;
                        if n == 0 {
                            break;
                        }
                        file.read_exact(&mut other[..n])?;
                        if buf[..n] != other[..n] {
                            return Err(invalid());
                        }
                    }
                    if file.read(&mut other)? != 0 {
                        return Err(invalid());
                    }
                    found = true;
                    break;
                };
            }
            if !found {
                pending.push(*p)
            }
        }
        if !pending.is_empty() {
            pack(dir, day, &pending)?
        }
        for p in parts {
            fs::remove_file(dir.join(&p.name))?
        }
    }
    if days > 0 {
        for a in entries(dir)?.iter().filter(|a| a.kind == "archive") {
            if (today - date(&a.name).ok_or_else(invalid)?).num_days() >= i64::from(days) {
                let path = dir.join(&a.name);
                verify(&path)?;
                fs::remove_file(path)?;
            }
        }
    }
    Ok(())
}
/// 启动和保留期变化时唤醒归档线程，失败保留分片并重试。
pub(crate) fn configure(days: u16) {
    static WORKER: OnceLock<std::thread::Thread> = OnceLock::new();
    DAYS.store(days, Ordering::Release);
    WORKER
        .get_or_init(|| {
            std::thread::spawn(|| {
                let mut completed = None;
                loop {
                    let key = (Local::now().date_naive(), DAYS.load(Ordering::Acquire));
                    if completed != Some(key) {
                        let result = seal().and_then(|_| {
                            let _lock = LOCK.lock().unwrap_or_else(|e| e.into_inner());
                            maintain(
                                &log_dir(),
                                Local::now().date_naive(),
                                DAYS.load(Ordering::Acquire),
                            )
                        });
                        FAILED.store(result.is_err(), Ordering::Release);
                        completed = result.is_ok().then_some(key);
                        if let Err(e) = result {
                            super::warn("logging", &format!("日志归档失败：{e}"))
                        }
                    }
                    let secs = 86400 - u64::from(Local::now().num_seconds_from_midnight());
                    std::thread::park_timeout(std::time::Duration::from_secs(secs.min(60)));
                }
            })
            .thread()
            .clone()
        })
        .unpark();
}
/// 返回管理清单，目录读取失败交由界面提示。
pub(crate) fn inventory() -> io::Result<serde_json::Value> {
    let _lock = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    Ok(
        serde_json::json!({"files":entries(&log_dir())?,"today":Local::now().date_naive().to_string(),"failed":FAILED.load(Ordering::Acquire)}),
    )
}
/// 仅删除身份未变化的完整归档。
pub(crate) fn delete(dir: &Path, ids: &[String]) -> io::Result<()> {
    let _lock = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let files = entries(dir)?;
    let mut paths = vec![];
    for id in ids {
        let f = files
            .iter()
            .find(|f| f.kind == "archive" && f.id == *id)
            .ok_or_else(invalid)?;
        let path = dir.join(&f.name);
        verify(&path)?;
        paths.push(path)
    }
    for path in paths {
        fs::remove_file(path)?
    }
    Ok(())
}
/// 导出前固定读取句柄，拒绝未知标识。
pub(crate) fn source(id: &str) -> io::Result<(String, File)> {
    let dir = log_dir();
    let f = entries(&dir)?
        .into_iter()
        .find(|f| f.id == id)
        .ok_or_else(invalid)?;
    let file = open(&dir.join(&f.name))?;
    Ok((f.name, file))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn conflicting_part_is_preserved() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("host.20260101-000000-123456789.log");
        let today = NaiveDate::from_ymd_opt(2026, 1, 2).unwrap();
        fs::write(&p, "first").unwrap();
        maintain(dir.path(), today, 0).unwrap();
        fs::write(&p, "other").unwrap();
        assert!(maintain(dir.path(), today, 0).is_err());
        assert_eq!(fs::read(&p).unwrap(), b"other");
        assert!(!is_part("../host.20260101-000000-123.log"));
    }
    #[test]
    fn daily() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path();
        let p = dir.join("host.20260101-000000-123456789.log");
        fs::write(&p, "hello").unwrap();
        fs::write(dir.join("host.log"), "active").unwrap();
        let day = part("host.20260101-000000-123456789.log").unwrap();
        maintain(dir, day, 0).unwrap();
        assert!(p.exists());
        maintain(dir, day.succ_opt().unwrap(), 0).unwrap();
        assert!(!p.exists());
        let z = dir.join("host-2026-01-01.zip");
        verify(&z).unwrap();
        fs::write(&p, "hello").unwrap();
        maintain(dir, day.succ_opt().unwrap(), 0).unwrap();
        assert!(!p.exists());
        assert_eq!(entries(dir).unwrap().len(), 2);
        assert!(delete(dir, &["../host.log".into()]).is_err());
        maintain(dir, day + chrono::Days::new(7), 7).unwrap();
        assert!(!z.exists());
        assert!(dir.join("host.log").exists());
    }
}
