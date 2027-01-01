use super::{invalid, Bundle, INVALID, LIMIT};
use crate::domain::mods::{content, revisions};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};

const INDEX: &str = "collection.mslpack";
const MAX: u64 = 4 * 1024 * 1024 * 1024;
struct Pending {
    _download: Option<tempfile::TempPath>,
    path: PathBuf,
    token: String,
}
static PENDING: Mutex<Option<Pending>> = Mutex::new(None);

fn hashes(bundle: &Bundle) -> BTreeSet<&str> {
    bundle
        .packs
        .iter()
        .filter_map(|p| p.locks.as_ref())
        .flat_map(|locks| locks.values().map(String::as_str))
        .collect()
}
fn signature(bundle: &Bundle) -> Result<String, String> {
    Ok(format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(bundle).map_err(invalid)?)
    ))
}
fn verify(dir: &Path, hash: &str) -> Result<(), String> {
    let (details, actual) = revisions::inspect(dir, hash)?;
    let text = fs::read_to_string(dir.join(hash).join("effective.mod")).map_err(invalid)?;
    if actual != hash || details.portable_text != text || !dir.join(hash).join("content").is_dir() {
        return Err(INVALID.into());
    }
    Ok(())
}
pub(crate) fn preview(path: &Path, game: &str) -> Result<serde_json::Value, String> {
    preview_owned(path, game, None)
}
pub(super) fn preview_owned(
    path: &Path,
    game: &str,
    download: Option<tempfile::TempPath>,
) -> Result<serde_json::Value, String> {
    let mut zip = zip::ZipArchive::new(File::open(path).map_err(invalid)?).map_err(invalid)?;
    if zip.len() > 100000 {
        return Err(INVALID.into());
    }
    if zip.index_for_name(INDEX).is_none() {
        return serde_json::to_value(super::open(path, game)?).map_err(invalid);
    }
    let mut bytes = vec![];
    zip.by_name(INDEX)
        .map_err(invalid)?
        .take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(invalid)?;
    let bundle = super::read(bytes, game)?;
    let expected = hashes(&bundle);
    if expected.is_empty() || game == "cities_skylines" {
        return Err(INVALID.into());
    }
    let mut total = 0u64;
    for i in 0..zip.len() {
        let file = zip.by_index(i).map_err(invalid)?;
        total = total
            .checked_add(file.size())
            .filter(|n| *n <= MAX)
            .ok_or(INVALID)?;
        let name = file.name().map_err(invalid)?;
        if name != INDEX
            && !name.split_once('/').is_some_and(|(hash, rest)| {
                expected.contains(hash)
                    && (rest == "effective.mod" || rest.starts_with("content/"))
                    && content::safe_relative(&name)
            })
        {
            return Err(INVALID.into());
        }
    }
    for hash in &expected {
        if zip
            .index_for_name(&format!("{hash}/effective.mod"))
            .is_none()
        {
            return Err(INVALID.into());
        }
    }
    let token = signature(&bundle)?;
    let mut value = serde_json::to_value(&bundle).map_err(invalid)?;
    value["offline"] = serde_json::json!({"token":token,"bytes":total,"count":expected.len()});
    *PENDING.lock().map_err(|_| INVALID)? = Some(Pending {
        _download: download,
        path: path.into(),
        token,
    });
    Ok(value)
}
pub(crate) fn discard(token: &str) {
    if let Ok(mut pending) = PENDING.lock() {
        if pending
            .as_ref()
            .is_some_and(|p| p.token == token && p._download.is_some())
        {
            *pending = None;
        }
    }
}
pub(crate) struct Staged {
    dir: tempfile::TempDir,
    root: PathBuf,
    hashes: Vec<String>,
}
pub(crate) fn stage(bundle: &Bundle, token: &str) -> Result<Staged, String> {
    if signature(bundle)? != token {
        return Err(INVALID.into());
    }
    let path = PENDING
        .lock()
        .map_err(|_| INVALID)?
        .as_ref()
        .filter(|pending| pending.token == token)
        .ok_or(INVALID)?
        .path
        .clone();
    let staged = extract(&path, bundle, &revisions::object_dir())?;
    let mut pending = PENDING.lock().map_err(|_| INVALID)?;
    if pending
        .as_ref()
        .is_some_and(|p| p.path == path && p.token == token)
    {
        *pending = None;
    }
    Ok(staged)
}
fn extract(path: &Path, bundle: &Bundle, root: &Path) -> Result<Staged, String> {
    fs::create_dir_all(root).map_err(invalid)?;
    let dir = tempfile::tempdir_in(root).map_err(invalid)?;
    let files = content::inventory(path, Some(dir.path()))?;
    if !files.get(INDEX).is_some_and(|f| f.bytes <= LIMIT) {
        return Err(INVALID.into());
    }
    let actual = super::open(&dir.path().join(INDEX), &bundle.game_id)?;
    if signature(&actual)? != signature(bundle)? {
        return Err(INVALID.into());
    }
    let expected = hashes(bundle);
    for name in files.keys() {
        if name != INDEX
            && !name.split_once('/').is_some_and(|(hash, rest)| {
                expected.contains(hash) && (rest == "effective.mod" || rest.starts_with("content/"))
            })
        {
            return Err(INVALID.into());
        }
    }
    for hash in &expected {
        verify(dir.path(), hash)?;
        if root.join(hash).try_exists().map_err(invalid)? {
            verify(root, hash)?
        }
    }
    Ok(Staged {
        dir,
        root: root.into(),
        hashes: expected.into_iter().map(String::from).collect(),
    })
}
impl Staged {
    pub(crate) fn publish(self) -> Result<(), String> {
        for hash in self.hashes {
            let dest = self.root.join(&hash);
            if !dest.try_exists().map_err(invalid)? {
                fs::rename(self.dir.path().join(&hash), dest).map_err(invalid)?;
            }
        }
        Ok(())
    }
}

pub(super) fn write(path: &Path, index: &[u8], bundle: &Bundle, root: &Path) -> Result<(), String> {
    let expected = hashes(bundle);
    if expected.is_empty() || bundle.game_id == "cities_skylines" {
        return Err(INVALID.into());
    }
    let mut temp =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(INVALID)?).map_err(invalid)?;
    let mut zip = zip::ZipWriter::new(temp.as_file_mut());
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    zip.start_file(INDEX, options).map_err(invalid)?;
    zip.write_all(index).map_err(invalid)?;
    let mut left = MAX - index.len() as u64;
    let mut count = 1;
    let mut buf = vec![0u8; 128 * 1024];
    for hash in expected {
        let dir = root.join(hash);
        let descriptor = dir.join("effective.mod");
        for path in [&dir, &descriptor] {
            if crate::domain::mods::import::is_link(&fs::symlink_metadata(path).map_err(invalid)?) {
                return Err(INVALID.into());
            }
        }
        let (text, details) =
            crate::domain::mods::descriptor::read_details(&descriptor).map_err(invalid)?;
        let folder = dir.join("content");
        let files = content::inventory(&folder, None)?;
        if files.is_empty()
            || text != details.portable_text
            || content::digest(&files, &text)? != hash
        {
            return Err(INVALID.into());
        }
        count += 1 + files.len();
        if count > 100000 {
            return Err(INVALID.into());
        }
        left = left.checked_sub(text.len() as u64).ok_or(INVALID)?;
        zip.start_file(format!("{hash}/effective.mod"), options)
            .map_err(invalid)?;
        zip.write_all(text.as_bytes()).map_err(invalid)?;
        for (relative, record) in files {
            let name = format!("{hash}/content/{relative}");
            if !content::safe_relative(&name) {
                return Err(INVALID.into());
            }
            left = left.checked_sub(record.bytes).ok_or(INVALID)?;
            let source = folder.join(relative);
            if crate::domain::mods::import::is_link(
                &fs::symlink_metadata(&source).map_err(invalid)?,
            ) {
                return Err(INVALID.into());
            }
            zip.start_file(name, options).map_err(invalid)?;
            let mut file = File::open(source).map_err(invalid)?.take(record.bytes + 1);
            let mut sha = Sha256::new();
            loop {
                let n = file.read(&mut buf).map_err(invalid)?;
                if n == 0 {
                    break;
                }
                sha.update(&buf[..n]);
                zip.write_all(&buf[..n]).map_err(invalid)?;
            }
            if format!("{:x}", sha.finalize()) != record.sha256 {
                return Err(INVALID.into());
            }
        }
    }
    zip.finish().map_err(invalid)?;
    temp.as_file().sync_all().map_err(invalid)?;
    temp.persist(path).map_err(invalid)?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::mods::collections::{encode, Info, Preset};
    fn fixture(root: &Path) -> (Bundle, String) {
        let source = root.join("source");
        fs::create_dir_all(source.join("content/common")).unwrap();
        let text = "name=\"Example\"\n";
        fs::write(source.join("effective.mod"), text).unwrap();
        fs::write(source.join("content/common/sample.txt"), b"sample").unwrap();
        let hash = content::digest(
            &content::inventory(&source.join("content"), None).unwrap(),
            text,
        )
        .unwrap();
        fs::rename(source, root.join(&hash)).unwrap();
        let bundle = Bundle {
            cover: None,
            format_version: 1,
            game_id: "hoi4".into(),
            info: Info {
                id: "demo".into(),
                name: "Demo".into(),
                version: "1".into(),
                default_pack_id: "a".into(),
                author: String::new(),
                description: String::new(),
                game_version: String::new(),
                required_dlc: vec![],
                cover_hash: None,
            },
            packs: vec![
                Preset {
                    id: "a".into(),
                    name: "A".into(),
                    mods: vec!["local:test.mod".into()],
                    locks: Some([("local:test.mod".into(), hash.clone())].into()),
                },
                Preset {
                    id: "b".into(),
                    name: "B".into(),
                    mods: vec!["steam:123".into()],
                    locks: None,
                },
            ],
        };
        (bundle, hash)
    }
    #[test]
    fn mixed_archive_checks_then_publishes() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let (bundle, hash) = fixture(root);
        let path = root.join("demo.mslpack");
        write(&path, &encode(&bundle).unwrap(), &bundle, root).unwrap();
        let mut value = preview(&path, "hoi4").unwrap();
        let meta = value.as_object_mut().unwrap().remove("offline").unwrap();
        assert_eq!(meta["count"], 1);
        let imported: Bundle = serde_json::from_value(value).unwrap();
        assert_eq!(signature(&imported).unwrap(), meta["token"]);
        assert!(imported.packs[1].locks.is_none());
        let dest = root.join("installed");
        let staged = extract(&path, &imported, &dest).unwrap();
        assert!(!dest.join(&hash).exists());
        staged.publish().unwrap();
        verify(&dest, &hash).unwrap();
        extract(&path, &imported, &dest).unwrap().publish().unwrap();
        let file = dest.join(&hash).join("content/common/sample.txt");
        fs::write(&file, b"changed").unwrap();
        assert!(extract(&path, &imported, &dest).is_err());
        assert_eq!(fs::read(file).unwrap(), b"changed");
    }
    #[test]
    fn altered_payload_fails_before_any_publication() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let (bundle, hash) = fixture(root);
        let path = root.join("demo.mslpack");
        let mut zip = zip::ZipWriter::new(File::create(&path).unwrap());
        for (name, bytes) in [
            (INDEX.to_owned(), encode(&bundle).unwrap()),
            (
                format!("{hash}/effective.mod"),
                fs::read(root.join(&hash).join("effective.mod")).unwrap(),
            ),
            (
                format!("{hash}/content/common/sample.txt"),
                b"altered".to_vec(),
            ),
        ] {
            zip.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(&bytes).unwrap();
        }
        zip.finish().unwrap();
        let dest = root.join("dest");
        assert!(extract(&path, &bundle, &dest).is_err());
        assert!(!dest.join(hash).exists());
    }
}
