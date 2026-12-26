//! 有界模组内容读取：目录与 ZIP 使用统一的可移植相对路径和内容哈希。

use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::path::Path;

use sha2::{Digest, Sha256};

const MAX_COPY_BYTES: u64 = 4 * 1024 * 1024 * 1024;
/// 单个 ZIP 与整合包分析共用的解压字节上限。
pub(super) const MAX_ZIP_BYTES: u64 = 16 * 1024 * 1024 * 1024;
const MAX_ENTRIES: usize = 100_000;

#[derive(Debug, PartialEq, Eq, serde::Serialize)]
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

struct Scan<'a> {
    inventory: Inventory,
    entries: usize,
    remaining: u64,
    target: Option<&'a Path>,
    events: Option<(&'a str, &'a mut super::events::Scan)>,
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
            .events
            .as_mut()
            .and_then(|(id, scan)| scan.buffer(id, &name, expected));
        let mut hash = Sha256::new();
        let mut bytes = 0;
        let mut buffer = [0u8; 64 * 1024];
        loop {
            if self
                .events
                .as_ref()
                .is_some_and(|(_, scan)| scan.cancelled())
            {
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
            if let Some(script) = &mut script {
                script.extend_from_slice(&buffer[..count]);
            }
            hash.update(&buffer[..count]);
            if let Some(output) = &mut output {
                output.write_all(&buffer[..count]).map_err(error)?;
            }
        }
        if bytes != expected {
            return Err(error("模组文件长度变化"));
        }
        if let Some(output) = output {
            output.sync_all().map_err(error)?;
        }
        if let (Some(script), Some((id, scan))) = (script, self.events.as_mut()) {
            scan.file(id, &name, &script);
        }
        self.remaining = remaining;
        self.inventory.insert(
            name,
            FileRecord {
                bytes,
                sha256: format!("{:x}", hash.finalize()),
            },
        );
        Ok(())
    }

    fn folder(&mut self, root: &Path, relative: &str) -> Result<(), String> {
        for entry in fs::read_dir(root).map_err(error)? {
            let entry = entry.map_err(error)?;
            let file_name = entry.file_name();
            let name = file_name
                .to_str()
                .ok_or_else(|| error("模组文件名编码无效"))?;
            let name = if relative.is_empty() {
                name.to_owned()
            } else {
                format!("{relative}/{name}")
            };
            self.check(&name)?;
            let metadata = fs::symlink_metadata(entry.path()).map_err(error)?;
            if super::import::is_link(&metadata) {
                return Err(error("模组含符号链接"));
            }
            if metadata.is_dir() {
                self.folder(&entry.path(), &name)?;
            } else if metadata.is_file() {
                let modified = metadata.modified().map_err(error)?;
                self.file(
                    name,
                    fs::File::open(entry.path()).map_err(error)?,
                    metadata.len(),
                )?;
                let after = fs::metadata(entry.path()).map_err(error)?;
                if after.modified().map_err(error)? != modified || after.len() != metadata.len() {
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
            let name = file.name().trim_end_matches('/').to_owned();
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

/// 读取完整内容，可同时复制到已创建的空暂存目录；失败时调用方销毁暂存。
pub(super) fn inventory(source: &Path, target: Option<&Path>) -> Result<Inventory, String> {
    scan_inventory(source, target, None)
}

pub(super) fn scan_inventory(
    source: &Path,
    target: Option<&Path>,
    events: Option<(&str, &mut super::events::Scan)>,
) -> Result<Inventory, String> {
    let metadata = fs::symlink_metadata(source).map_err(error)?;
    if super::import::is_link(&metadata) {
        return Err(error("内容根为符号链接"));
    }
    let mut scan = Scan {
        inventory: BTreeMap::new(),
        entries: 0,
        remaining: byte_budget(metadata.is_file(), target.is_some()),
        target,
        events,
    };
    if metadata.is_dir() {
        scan.folder(source, "")?;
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
            inventory: Inventory::new(),
            entries: 0,
            remaining: 3,
            target: None,
            events: None,
        };
        assert!(scan.file("bad".into(), &b"abcd"[..], 3).is_err());
        assert!(scan.file("short".into(), &b"a"[..], 3).is_err());
        scan.file("ok".into(), &b"abc"[..], 3).unwrap();
        assert_eq!(scan.remaining, 0);
        assert!(scan.file("extra".into(), &b"d"[..], 1).is_err());
        assert_eq!(scan.inventory.len(), 1);
    }
}
