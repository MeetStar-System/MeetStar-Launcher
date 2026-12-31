//! 单游戏模组迁移。跨卷先复制并逐文件校验，提交路径前保留原件供回滚。
//! Windows 拒绝重解析点，macOS 拒绝符号链接，不沿描述文件移动目录以外的内容。

use super::*;
use std::io::{Read, Write};

#[derive(Serialize)]
pub(super) struct Preview {
    source: PathBuf,
    destination: PathBuf,
    names: Vec<String>,
    bytes: u64,
    pub(super) available: u64,
    pub(super) token: String,
}

struct Item {
    source: PathBuf,
    target: PathBuf,
    descriptor: PathBuf,
    original: String,
    updated: String,
    digest: Vec<u8>,
}

pub(super) struct Plan {
    items: Vec<Item>,
    pub(super) preview: Preview,
}

#[cfg(windows)]
fn available(dir: &Path) -> Result<u64, String> {
    use std::os::windows::ffi::OsStrExt;
    let wide: Vec<_> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut free = 0;
    // 字符串以 NUL 结尾，仅读取当前用户可使用的字节数。
    if unsafe {
        windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    } == 0
    {
        return Err(io_error(io::Error::last_os_error()));
    }
    Ok(free)
}
#[cfg(target_os = "macos")]
fn available(dir: &Path) -> Result<u64, String> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(dir.as_os_str().as_bytes()).map_err(io_error)?;
    let mut info = std::mem::MaybeUninit::<libc::statvfs>::uninit();
    // statvfs 成功后才读取结构体。
    if unsafe { libc::statvfs(path.as_ptr(), info.as_mut_ptr()) } != 0 {
        return Err(io_error(io::Error::last_os_error()));
    }
    let info = unsafe { info.assume_init() };
    Ok((info.f_bavail as u64).saturating_mul(info.f_frsize as u64))
}

fn walk(
    path: &Path,
    target: Option<&Path>,
    depth: usize,
    hash: &mut Sha256,
    bytes: &mut u64,
    progress: &impl Fn(u64),
) -> Result<(), String> {
    let meta = fs::symlink_metadata(path).map_err(io_error)?;
    if depth > 64 || import::is_link(&meta) {
        return Err(INVALID.into());
    }
    if meta.is_dir() {
        hash.update(b"D");
        if let Some(out) = target {
            fs::create_dir(out).map_err(io_error)?;
        }
        for child in paradox::children(path)? {
            let name = child
                .file_name()
                .and_then(|n| n.to_str())
                .filter(|n| import::portable_component(n))
                .ok_or(INVALID)?;
            hash.update((name.len() as u64).to_le_bytes());
            hash.update(name.as_bytes());
            walk(
                &child,
                target.map(|p| p.join(name)).as_deref(),
                depth + 1,
                hash,
                bytes,
                progress,
            )?;
        }
        hash.update(b"E");
    } else if meta.is_file() {
        hash.update(b"F");
        hash.update(meta.len().to_le_bytes());
        let mut input = fs::File::open(path).map_err(io_error)?;
        let mut output = target
            .map(fs::File::create_new)
            .transpose()
            .map_err(io_error)?;
        let mut buffer = vec![0; 128 * 1024];
        loop {
            let len = input.read(&mut buffer).map_err(io_error)?;
            if len == 0 {
                break;
            }
            hash.update(&buffer[..len]);
            if let Some(out) = &mut output {
                out.write_all(&buffer[..len]).map_err(io_error)?;
            }
            *bytes += len as u64;
            progress(*bytes);
        }
        if let Some(out) = output {
            out.sync_all().map_err(io_error)?;
        }
    } else {
        return Err(INVALID.into());
    }
    Ok(())
}

fn digest(path: &Path, bytes: &mut u64) -> Result<Vec<u8>, String> {
    let mut hash = Sha256::new();
    walk(path, None, 0, &mut hash, bytes, &|_| {})?;
    Ok(hash.finalize().to_vec())
}

pub(super) fn plan(
    game_dir: &Path,
    dirs: &Directories,
    target: Option<&Path>,
) -> Result<Plan, String> {
    let source = location(game_dir, dirs.install.as_deref())?;
    let destination = location(game_dir, target)?;
    let default = location(game_dir, None)?;
    if dirs.install.is_some() && !source.is_dir() {
        return Err(INVALID.into());
    }
    if source.is_dir() && destination.is_dir() {
        let from = normal(&source)?;
        let to = normal(&destination)?;
        if from.starts_with(&to) || to.starts_with(&from) {
            return Err(INVALID.into());
        }
    }
    let mut bytes = 0;
    let mut names = Vec::new();
    let mut items = Vec::new();
    let mut seen = HashSet::new();
    let mut other_paths = Vec::new();
    let mut hash = Sha256::new();
    hash.update(serde_json::to_vec(&(&source, &destination, dirs)).map_err(io_error)?);
    for file in paradox::children(&default)? {
        if !file
            .extension()
            .is_some_and(|v| v.eq_ignore_ascii_case("mod"))
        {
            continue;
        }
        let meta = fs::symlink_metadata(&file).map_err(io_error)?;
        if !meta.is_file() || import::is_link(&meta) {
            return Err(INVALID.into());
        }
        let (original, details) = descriptor::read_details(&file).map_err(io_error)?;
        if original.starts_with(paradox::GENERATED_MARKER) {
            continue;
        }
        let fields = &details.fields;
        let Some(value) = fields.get("path").or_else(|| fields.get("archive")) else {
            continue;
        };
        let path = game_dir.join(value);
        if path.parent() != Some(&source) {
            if let Ok(other) = path.canonicalize() {
                other_paths.push(other);
            }
            continue;
        }
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .filter(|s| import::portable_component(s))
            .ok_or(INVALID)?;
        let filename = file.file_name().and_then(|n| n.to_str()).ok_or(INVALID)?;
        if !seen.insert(name.to_lowercase()) {
            return Err(INVALID.into());
        }
        if filename.starts_with("msl_external_")
            || (fields.contains_key("remote_file_id") && !filename.starts_with("msl_local_"))
        {
            continue;
        }
        let meta = fs::symlink_metadata(&path).map_err(io_error)?;
        if details.location_ranges.len() != 1
            || import::is_link(&meta)
            || !(meta.is_dir()
                && path.join("descriptor.mod").is_file()
                && fields.contains_key("path")
                || meta.is_file()
                    && fields.contains_key("archive")
                    && name.to_ascii_lowercase().ends_with(".zip"))
        {
            return Err(INVALID.into());
        }
        let dest = destination.join(name);
        if dest.try_exists().map_err(io_error)? {
            return Err(INVALID.into());
        }
        let mut updated = original.clone();
        updated.replace_range(
            details.location_ranges[0].clone(),
            &format!("\"{}\"", reference(game_dir, &dest)?),
        );
        let digest = digest(&path, &mut bytes)?;
        hash.update(serde_json::to_vec(&(filename, &original, &digest)).map_err(io_error)?);
        names.push(name.to_string());
        items.push(Item {
            source: path,
            target: dest,
            descriptor: file,
            original,
            updated,
            digest,
        });
    }
    for item in &items {
        let path = item.source.canonicalize().map_err(io_error)?;
        if other_paths
            .iter()
            .any(|other| other.starts_with(&path) || path.starts_with(other))
        {
            return Err(INVALID.into());
        }
    }
    let parent = destination
        .ancestors()
        .find(|p| p.is_dir())
        .ok_or(INVALID)?;
    let available = available(parent)?;
    let preview = Preview {
        source,
        destination,
        names,
        bytes,
        available,
        token: format!("{:x}", hash.finalize()),
    };
    Ok(Plan { items, preview })
}

fn rename_new(from: &Path, to: &Path) -> Result<(), String> {
    match fs::symlink_metadata(to) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => fs::rename(from, to).map_err(io_error),
        _ => Err(CHANGED.into()),
    }
}

pub(super) fn commit(
    plan: Plan,
    progress: impl Fn(u64),
    save: impl FnOnce() -> Result<(), String>,
    warnings: &mut Vec<String>,
) -> Result<(), String> {
    let Plan { items, preview } = plan;
    if preview.available < preview.bytes {
        return Err(SPACE.into());
    }
    fs::create_dir_all(&preview.destination).map_err(io_error)?;
    let stage = tempfile::tempdir_in(&preview.destination).map_err(io_error)?;
    if items.is_empty() {
        return save();
    }
    let mut copied = 0;
    let stamp = std::cell::Cell::new(std::time::Instant::now());
    for (index, item) in items.iter().enumerate() {
        let out = stage.path().join(index.to_string());
        let mut hash = Sha256::new();
        walk(
            &item.source,
            Some(&out),
            0,
            &mut hash,
            &mut copied,
            &|bytes| {
                if stamp.get().elapsed().as_millis() >= 100 {
                    progress(bytes);
                    stamp.set(std::time::Instant::now());
                }
            },
        )?;
        if hash.finalize().as_slice() != item.digest || digest(&out, &mut 0)? != item.digest {
            return Err(CHANGED.into());
        }
    }
    progress(copied);
    // 原件暂存目录由事务显式清理，回滚失败时禁止由 TempDir 析构删除。
    let backup = tempfile::Builder::new()
        .prefix(".msl-restore-")
        .tempdir_in(&preview.source)
        .map_err(io_error)?
        .keep();
    let (mut parked, mut published, mut written) = (0, 0, 0);
    let result = (|| {
        for (index, item) in items.iter().enumerate() {
            let original = backup.join(index.to_string());
            rename_new(&item.source, &original)?;
            parked += 1;
            if digest(&original, &mut 0)? != item.digest
                || fs::read_to_string(&item.descriptor).map_err(io_error)? != item.original
            {
                return Err(CHANGED.into());
            }
            rename_new(&stage.path().join(index.to_string()), &item.target)?;
            published += 1;
            super::super::atomic_write(&item.descriptor, item.updated.as_bytes())
                .map_err(io_error)?;
            written += 1;
        }
        save()
    })();
    if let Err(error) = result {
        let mut failed = false;
        for (index, item) in items[..parked].iter().enumerate().rev() {
            if rename_new(&backup.join(index.to_string()), &item.source).is_err() {
                failed = true;
                continue;
            }
            if index < written
                && (fs::read_to_string(&item.descriptor).ok().as_ref() != Some(&item.updated)
                    || super::super::atomic_write(&item.descriptor, item.original.as_bytes())
                        .is_err())
            {
                failed = true;
                continue;
            }
            if index < published
                && (digest(&item.target, &mut 0).ok().as_ref() != Some(&item.digest)
                    || rename_new(&item.target, &stage.path().join(index.to_string())).is_err())
            {
                failed = true;
            }
        }
        if failed {
            crate::logging::warn(
                "mods",
                &format!(
                    "迁移回滚失败，检查 {} 和 {}：{error}",
                    backup.display(),
                    preview.destination.display()
                ),
            );
            return Err(RECOVERY.into());
        }
        fs::remove_dir(&backup).map_err(io_error)?;
        return Err(error);
    }
    // 迁移期间外部程序可能继续写入已打开的原件，发生变化时保留备份供用户检查。
    for (index, item) in items.iter().enumerate() {
        if digest(&backup.join(index.to_string()), &mut 0)
            .ok()
            .as_ref()
            != Some(&item.digest)
        {
            warnings.push(format!("{}: {CHANGED}", backup.display()));
            return Ok(());
        }
    }
    if let Err(e) = fs::remove_dir_all(&backup) {
        warnings.push(format!("{}: {e}", backup.display()));
    }
    Ok(())
}
