//! 有界模组内容读取：目录与 ZIP 使用统一的可移植相对路径和内容哈希。

use std::collections::BTreeMap;
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Instant, SystemTime};

use sha2::{Digest, Sha256};

const MAX_COPY_BYTES: u64 = 4 * 1024 * 1024 * 1024;
/// 单个 ZIP 与整合包分析共用的解压字节上限。
pub(super) const MAX_ZIP_BYTES: u64 = 16 * 1024 * 1024 * 1024;
const MAX_ENTRIES: usize = 100_000;

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub(super) struct FileRecord {
    pub bytes: u64,
    pub sha256: String,
}

pub(super) type Inventory = BTreeMap<String, FileRecord>;

fn error(e: impl std::fmt::Display) -> String {
    format!("MOD_IO: {e}")
}

pub(super) fn safe_relative(name: &str) -> bool {
    let parts: Vec<_> = name.split('/').collect();
    parts.len() <= 64
        && parts
            .iter()
            .all(|part| super::import::portable_component(part))
}

// 只读目录逐块哈希，文件体积不占用索引内存。解压和落盘分别限制资源消耗。
fn byte_budget(is_zip: bool, is_copy: bool) -> u64 {
    if is_copy {
        MAX_COPY_BYTES
    } else if is_zip {
        MAX_ZIP_BYTES
    } else {
        u64::MAX
    }
}

type Cache = HashMap<PathBuf, (SystemTime, FileRecord)>;
static LAST: LazyLock<Mutex<Arc<Cache>>> = LazyLock::new(Default::default);

/// 请求专属累计进度，无需预先遍历整个目录。
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Progress {
    mod_id: String,
    files: usize,
    pub(super) reused: usize,
}

/// 仅供只读分析使用，未完成的索引在请求结束时丢弃。
pub(crate) struct Run {
    pub(super) events: Option<super::events::Scan>,
    pub(super) localisation: Option<super::events::Scan>,
    pub(super) focuses: Option<super::events::Scan>,
    request: u64,
    previous: Arc<Cache>,
    next: Cache,
    publish: bool,
    pub(super) progress: Progress,
    send: Box<dyn Fn(Progress) + Send>,
    last: Instant,
}

impl Run {
    /// 强制重扫跳过旧摘要，成功后仍可供下次复用。
    pub(crate) fn new(
        request: u64,
        deep: bool,
        force: bool,
        send: impl Fn(Progress) + Send + 'static,
    ) -> Self {
        Self {
            request,
            events: deep.then(|| super::events::Scan::new(request)),
            localisation: deep.then(|| super::events::Scan::localisation(request)),
            focuses: deep.then(|| super::events::Scan::focuses(request)),
            previous: if force {
                Arc::default()
            } else {
                LAST.lock().unwrap().clone()
            },
            next: Cache::new(),
            publish: true,
            progress: Progress {
                mod_id: String::new(),
                files: 0,
                reused: 0,
            },
            send: Box::new(send),
            last: Instant::now(),
        }
    }
    pub(super) fn disable_cache(&mut self) {
        self.previous = Arc::default();
        self.publish = false;
    }
    pub(super) fn cancelled(&self) -> bool {
        super::events::cancelled(self.request)
    }
    pub(super) fn complete(&mut self) {
        if self.cancelled() {
            return;
        }
        (self.send)(self.progress.clone());
        if self.publish {
            let mut last = LAST.lock().unwrap();
            if !self.cancelled() {
                *last = Arc::new(std::mem::take(&mut self.next));
            }
        }
    }
    fn tick(&mut self, id: &str, done: bool, reused: bool) {
        self.progress.files += usize::from(done);
        self.progress.reused += usize::from(reused);
        if self.progress.mod_id != id || self.last.elapsed().as_millis() >= 120 {
            self.progress.mod_id = id.into();
            (self.send)(self.progress.clone());
            self.last = Instant::now();
        }
    }
    fn parser(&mut self, path: &str) -> Option<&mut super::events::Scan> {
        let lower = path.to_ascii_lowercase();
        if lower.starts_with("localisation/") {
            self.localisation.as_mut()
        } else if lower.starts_with("common/national_focus/") || lower.starts_with("missions/") {
            self.focuses.as_mut()
        } else {
            self.events.as_mut()
        }
    }
}

// 只缓存资源文件。未知扩展名也可能是脚本。
fn resource(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|s| s.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref(),
        Some(
            "dds"
                | "png"
                | "tga"
                | "jpg"
                | "bmp"
                | "ogg"
                | "wav"
                | "mp3"
                | "mesh"
                | "anim"
                | "ttf"
                | "otf"
        )
    )
}

fn hash_stream(
    input: &mut impl Read,
    expected: u64,
    request: Option<u64>,
    script: &mut Option<Vec<u8>>,
    output: &mut Option<fs::File>,
) -> Result<FileRecord, String> {
    let mut hash = Sha256::new();
    let mut bytes = 0;
    let mut buffer = [0u8; 64 * 1024];
    loop {
        if request.is_some_and(super::events::cancelled) {
            return Err(error("分析已取消"));
        }
        let count = input.read(&mut buffer).map_err(error)?;
        if count == 0 {
            break;
        }
        bytes += count as u64;
        if bytes > expected {
            return Err(error("模组内容读取期间发生变化或超限"));
        }
        if let Some(script) = script {
            script.extend_from_slice(&buffer[..count]);
        }
        hash.update(&buffer[..count]);
        if let Some(output) = output {
            output.write_all(&buffer[..count]).map_err(error)?;
        }
    }
    if bytes != expected {
        return Err(error("模组文件长度变化"));
    }
    Ok(FileRecord {
        bytes,
        sha256: format!("{:x}", hash.finalize()),
    })
}

struct Resource {
    name: String,
    path: PathBuf,
    modified: SystemTime,
    bytes: u64,
}
impl Resource {
    fn read(&self, request: u64) -> Result<FileRecord, String> {
        let before = fs::symlink_metadata(&self.path).map_err(error)?;
        if super::import::is_link(&before)
            || !before.is_file()
            || before.modified().map_err(error)? != self.modified
            || before.len() != self.bytes
        {
            return Err(error("模组文件在扫描期间变化"));
        }
        let mut file = fs::File::open(&self.path).map_err(error)?;
        let record = hash_stream(&mut file, self.bytes, Some(request), &mut None, &mut None)?;
        let after = fs::symlink_metadata(&self.path).map_err(error)?;
        if super::import::is_link(&after)
            || after.modified().map_err(error)? != self.modified
            || after.len() != self.bytes
        {
            return Err(error("模组文件在扫描期间变化"));
        }
        Ok(record)
    }
}

struct Scan<'a> {
    pending: Vec<Resource>,
    inventory: Inventory,
    entries: usize,
    remaining: u64,
    target: Option<&'a Path>,
    run: Option<(&'a str, &'a mut Run)>,
}

impl Scan<'_> {
    fn check(&mut self, name: &str) -> Result<(), String> {
        self.entries += 1;
        if self.entries > MAX_ENTRIES || !safe_relative(name) {
            return Err(error("模组内容路径或条目上限无效"));
        }
        Ok(())
    }

    fn file(&mut self, name: String, mut input: impl Read, expected: u64) -> Result<(), String> {
        if self.inventory.contains_key(&name) {
            return Err(error("模组内容路径重复"));
        }
        let remaining = self.remaining.checked_sub(expected).ok_or_else(|| {
            error(if self.target.is_some() {
                "模组快照超过 4 GiB"
            } else {
                "ZIP 解压内容超过 16 GiB"
            })
        })?;
        let mut output = if let Some(target) = self.target {
            let path = target.join(&name);
            fs::create_dir_all(path.parent().ok_or_else(|| error("无效路径"))?).map_err(error)?;
            Some(
                fs::OpenOptions::new()
                    .create_new(true)
                    .write(true)
                    .open(path)
                    .map_err(error)?,
            )
        } else {
            None
        };
        let mut script = self
            .run
            .as_mut()
            .and_then(|(id, scan)| scan.parser(&name)?.buffer(id, &name, expected));
        let record = hash_stream(
            &mut input,
            expected,
            self.run.as_ref().map(|(_, r)| r.request),
            &mut script,
            &mut output,
        )?;
        if let Some(output) = output {
            output.sync_all().map_err(error)?;
        }
        if let (Some(script), Some((id, scan))) = (script, self.run.as_mut()) {
            scan.parser(&name).unwrap().file(id, &name, &script);
        }
        if let Some((id, run)) = &mut self.run {
            run.tick(id, true, false);
        }
        self.remaining = remaining;
        self.inventory.insert(name, record);
        Ok(())
    }

    // 工作者只返回摘要，缓存、进度和有序索引都在调用线程更新。
    fn flush_resources(&mut self) -> Result<(), String> {
        if self.pending.is_empty() {
            return Ok(());
        }
        let (id, run) = self.run.as_mut().unwrap();
        let request = run.request;
        let jobs = std::mem::take(&mut self.pending);
        let workers = std::thread::available_parallelism()
            .map_or(1, usize::from)
            .min(4);
        let records = std::thread::scope(|scope| {
            let handles: Vec<_> = jobs
                .chunks(jobs.len().div_ceil(workers))
                .map(|chunk| {
                    std::thread::Builder::new().spawn_scoped(scope, move || {
                        chunk
                            .iter()
                            .map(|job| job.read(request))
                            .collect::<Result<Vec<_>, String>>()
                    })
                })
                .collect::<std::io::Result<_>>()
                .map_err(error)?;
            let mut records = Vec::with_capacity(jobs.len());
            for handle in handles {
                records.extend(handle.join().map_err(|_| error("扫描线程异常"))??);
            }
            Ok::<_, String>(records)
        })?;
        for (job, record) in jobs.into_iter().zip(records) {
            if run.next.len() < MAX_ENTRIES {
                run.next.insert(job.path, (job.modified, record.clone()));
            }
            self.inventory.insert(job.name, record);
            run.tick(id, true, false);
        }
        Ok(())
    }

    fn folder(&mut self, root: &Path, relative: &str, depth: usize) -> Result<(), String> {
        for entry in fs::read_dir(root).map_err(error)? {
            let entry = entry.map_err(error)?;
            let file_name = entry.file_name();
            let component = file_name
                .to_str()
                .ok_or_else(|| error("模组文件名编码无效"))?;
            let name = if relative.is_empty() {
                component.to_owned()
            } else {
                format!("{relative}/{component}")
            };
            // 目录枚举已校验父路径。Windows 的目录项自带不跟随链接的元数据。
            self.entries += 1;
            if self.entries > MAX_ENTRIES
                || depth >= 64
                || !super::import::portable_component(component)
            {
                return Err(error("模组内容路径或条目上限无效"));
            }
            let metadata = entry.metadata().map_err(error)?;
            if super::import::is_link(&metadata) {
                return Err(error("模组含符号链接"));
            }
            if metadata.is_dir() {
                self.folder(&entry.path(), &name, depth + 1)?;
            } else if metadata.is_file() {
                let modified = metadata.modified().map_err(error)?;
                let path = entry.path();
                let cacheable = self.run.is_some() && resource(&path);
                if let Some((id, run)) = &mut self.run {
                    if run.cancelled() {
                        return Err(error("分析已取消"));
                    }
                    if let Some((_, record)) = run.previous.get(&path).filter(|(time, record)| {
                        cacheable && *time == modified && record.bytes == metadata.len()
                    }) {
                        self.inventory.insert(name, record.clone());
                        if run.publish && run.next.len() < MAX_ENTRIES {
                            run.next.insert(path, (modified, record.clone()));
                        }
                        run.tick(id, true, true);
                        continue;
                    }
                    if cacheable && run.publish {
                        self.pending.push(Resource {
                            name,
                            path,
                            modified,
                            bytes: metadata.len(),
                        });
                        if self.pending.len() >= 512 {
                            self.flush_resources()?;
                        }
                        continue;
                    }
                }
                self.file(name, fs::File::open(&path).map_err(error)?, metadata.len())?;
                let after = fs::symlink_metadata(&path).map_err(error)?;
                if super::import::is_link(&after)
                    || after.modified().map_err(error)? != modified
                    || after.len() != metadata.len()
                {
                    return Err(error("模组文件在扫描期间变化"));
                }
            } else {
                return Err(error("模组包含特殊文件"));
            }
        }
        Ok(())
    }

    fn zip(&mut self, path: &Path) -> Result<(), String> {
        let mut archive =
            zip::ZipArchive::new(fs::File::open(path).map_err(error)?).map_err(error)?;
        if archive.len() > MAX_ENTRIES {
            return Err(error("ZIP 条目超限"));
        }
        for index in 0..archive.len() {
            let file = archive.by_index(index).map_err(error)?;
            let name = file.name().map_err(error)?.trim_end_matches('/').to_owned();
            self.check(&name)?;
            if file.enclosed_name().is_none()
                || file
                    .unix_mode()
                    .is_some_and(|mode| !matches!(mode & 0o170000, 0 | 0o100000 | 0o040000))
            {
                return Err(error("ZIP 含非法路径或特殊文件"));
            }
            if !file.is_dir() {
                let size = file.size();
                self.file(name, file, size)?;
            }
        }
        Ok(())
    }
}

/// 工坊目录不是压缩输入，允许大型模组流式复制。重新读取副本并逐文件核对大小和摘要。
pub(super) fn copy_installed(source: &Path, target: &Path) -> Result<(), String> {
    let meta = fs::symlink_metadata(source).map_err(error)?;
    if !meta.is_dir() || super::import::is_link(&meta) {
        return Err(error("工坊来源目录无效"));
    }
    let mut scan = Scan {
        pending: vec![],
        inventory: Inventory::new(),
        entries: 0,
        remaining: u64::MAX,
        target: Some(target),
        run: None,
    };
    scan.folder(source, "", 0)?;
    scan.flush_resources()?;
    if scan.inventory.is_empty() || scan.inventory != inventory(target, None)? {
        return Err(error("工坊副本校验失败"));
    }
    Ok(())
}

/// 读取完整内容，可同时复制到已创建的空暂存目录；失败时调用方销毁暂存。
pub(super) fn inventory(source: &Path, target: Option<&Path>) -> Result<Inventory, String> {
    scan_inventory(source, target, None)
}

pub(super) fn scan_inventory(
    source: &Path,
    target: Option<&Path>,
    run: Option<(&str, &mut Run)>,
) -> Result<Inventory, String> {
    if target.is_some() && run.is_some() {
        return Err(error("只读分析不可写入快照"));
    }
    let metadata = fs::symlink_metadata(source).map_err(error)?;
    if super::import::is_link(&metadata) {
        return Err(error("内容根为符号链接"));
    }
    let mut scan = Scan {
        pending: vec![],
        inventory: BTreeMap::new(),
        entries: 0,
        remaining: byte_budget(metadata.is_file(), target.is_some()),
        target,
        run,
    };
    if let Some((id, run)) = &mut scan.run {
        run.tick(id, false, false);
    }
    if metadata.is_dir() {
        scan.folder(source, "", 0)?;
        scan.flush_resources()?;
    } else if metadata.is_file() {
        scan.zip(source)?;
    } else {
        return Err(error("内容根无效"));
    }
    Ok(scan.inventory)
}

pub(super) fn digest(inventory: &Inventory, descriptor: &str) -> Result<String, String> {
    let bytes = serde_json::to_vec(&(descriptor, inventory)).map_err(error)?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

pub(super) fn is_hash(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parallel_resources_match_serial_inventory_across_batches() {
        let dir = tempfile::tempdir().unwrap();
        for i in 0..515 {
            fs::write(dir.path().join(format!("{i}.dds")), i.to_string()).unwrap();
        }
        let mut run = Run::new(0, false, true, |_| {});
        let files = scan_inventory(dir.path(), None, Some(("a", &mut run))).unwrap();
        assert_eq!(files, inventory(dir.path(), None).unwrap());
        assert_eq!(run.progress.files, 515);
        assert_eq!(run.next.len(), 515);
    }

    #[test]
    fn only_unchanged_resources_are_reused() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let image = root.join("image.dds");
        let script = root.join("script.txt");
        let removed = root.join("removed.png");
        fs::write(&image, b"one").unwrap();
        fs::write(&script, b"one").unwrap();
        fs::write(&removed, b"old").unwrap();
        let mut first = Run::new(0, false, true, |_| {});
        let before = scan_inventory(root, None, Some(("a", &mut first))).unwrap();
        let cache = Arc::new(first.next);
        let mut cancelled = Run::new(u64::MAX, false, false, |_| {});
        cancelled.previous = cache.clone();
        assert!(scan_inventory(root, None, Some(("a", &mut cancelled))).is_err());
        assert!(cancelled.next.is_empty());
        let modified = fs::metadata(&image).unwrap().modified().unwrap();
        fs::remove_file(&removed).unwrap();
        fs::write(root.join("new.png"), b"new").unwrap();
        for file in [&image, &script] {
            fs::write(file, b"two").unwrap();
            fs::File::options()
                .write(true)
                .open(file)
                .unwrap()
                .set_modified(modified)
                .unwrap();
        }
        let mut warm = Run::new(0, false, true, |_| {});
        warm.previous = cache.clone();
        let cached = scan_inventory(root, None, Some(("a", &mut warm))).unwrap();
        assert_eq!(warm.progress.reused, 1);
        assert_eq!(warm.progress.files, 3);
        assert_eq!(cached["image.dds"], before["image.dds"]);
        assert_ne!(cached["script.txt"], before["script.txt"]);
        assert!(!warm.next.contains_key(&removed));
        let full = inventory(root, None).unwrap();
        assert_ne!(cached["image.dds"], full["image.dds"]);
        let mut force = Run::new(0, false, true, |_| {});
        assert_eq!(
            scan_inventory(root, None, Some(("a", &mut force))).unwrap(),
            full
        );
        let mut locked = Run::new(0, false, false, |_| {});
        locked.previous = cache.clone();
        locked.disable_cache();
        assert_eq!(
            scan_inventory(root, None, Some(("a", &mut locked))).unwrap(),
            full
        );
        assert!(locked.next.is_empty());
        fs::write(&image, b"longer").unwrap();
        let mut changed = Run::new(0, false, false, |_| {});
        changed.previous = cache;
        assert_eq!(
            scan_inventory(root, None, Some(("a", &mut changed))).unwrap(),
            inventory(root, None).unwrap()
        );
        assert_eq!(changed.progress.reused, 0);
    }

    #[test]
    fn large_directory_scan_keeps_zip_and_copy_limits_separate() {
        let gib = 1024u64.pow(3);
        assert!(byte_budget(false, false) >= 20 * gib);
        assert_eq!(byte_budget(true, false), 16 * gib);
        for is_zip in [true, false] {
            assert_eq!(byte_budget(is_zip, true), 4 * gib);
        }
    }

    #[test]
    fn streaming_checks_declared_length_and_remaining_budget() {
        let mut scan = Scan {
            pending: vec![],
            inventory: Inventory::new(),
            entries: 0,
            remaining: 3,
            target: None,
            run: None,
        };
        assert!(scan.file("bad".into(), &b"abcd"[..], 3).is_err());
        assert!(scan.file("short".into(), &b"a"[..], 3).is_err());
        scan.file("ok".into(), &b"abc"[..], 3).unwrap();
        assert_eq!(scan.remaining, 0);
        assert!(scan.file("extra".into(), &b"d"[..], 1).is_err());
        assert_eq!(scan.inventory.len(), 1);
    }
}
