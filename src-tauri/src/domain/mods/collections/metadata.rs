use super::{
    invalid, label, BTreeMap, Bundle, Deserialize, Digest, Engine, HashSet, Record, Serialize,
    Sha256, INVALID, STANDARD,
};
use std::path::PathBuf;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Dlc {
    id: String,
    name: String,
}

fn dir() -> PathBuf {
    crate::domain::config::default_directory().join("modpacks/covers")
}
fn bytes(value: &str) -> Result<Vec<u8>, String> {
    if value.len() > 350000 {
        return Err(INVALID.into());
    }
    let data = STANDARD.decode(value).map_err(invalid)?;
    if data.len() > 256 * 1024 {
        return Err(INVALID.into());
    }
    Ok(data)
}
pub(super) fn hash(value: &str) -> Result<String, String> {
    Ok(format!("{:x}", Sha256::digest(bytes(value)?)))
}
pub(super) fn validate(bundle: &Bundle) -> Result<(), String> {
    let info = &bundle.info;
    let version = &info.game_version;
    let mut ids = HashSet::new();
    if version.len() > 64
        || (!version.is_empty()
            && !version
                .strip_suffix(".*")
                .unwrap_or(version)
                .split('.')
                .all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())))
        || info.required_dlc.len() > 128
        || (!info.required_dlc.is_empty() && bundle.game_id == "cities_skylines")
        || info.required_dlc.iter().any(|d| {
            !label(&d.name, 256)
                || !ids.insert(d.id.to_ascii_lowercase())
                || d.id.len() > 512
                || !d.id.to_ascii_lowercase().ends_with(".dlc")
                || !super::super::content::safe_relative(&d.id)
        })
    {
        return Err(INVALID.into());
    }
    if info.cover_hash != bundle.cover.as_deref().map(hash).transpose()? {
        return Err(INVALID.into());
    }
    if let Some(value) = &bundle.cover {
        let data = bytes(value)?;
        let mut reader =
            image::ImageReader::with_format(std::io::Cursor::new(&data), image::ImageFormat::Jpeg);
        let mut limits = image::Limits::default();
        limits.max_image_width = Some(1280);
        limits.max_image_height = Some(720);
        limits.max_alloc = Some(16 * 1024 * 1024);
        reader.limits(limits);
        reader.decode().map_err(invalid)?;
    }
    Ok(())
}
pub(super) fn store(bundle: &Bundle) -> Result<(), String> {
    if let (Some(value), Some(id)) = (&bundle.cover, &bundle.info.cover_hash) {
        super::super::atomic_write(&dir().join(id), &bytes(value)?).map_err(invalid)?;
    }
    Ok(())
}
pub(super) fn covers(records: &[Record]) -> BTreeMap<String, String> {
    let mut result = BTreeMap::new();
    for id in records
        .iter()
        .filter_map(|r| r.origin.as_ref()?.info.cover_hash.as_ref())
    {
        if result.contains_key(id) || !super::super::content::is_hash(id) {
            continue;
        }
        let path = dir().join(id);
        if std::fs::metadata(&path).is_ok_and(|m| m.len() <= 256 * 1024) {
            if let Ok(data) = std::fs::read(path) {
                if format!("{:x}", Sha256::digest(&data)) == *id {
                    result.insert(id.clone(), STANDARD.encode(data));
                }
            }
        }
    }
    result
}

pub(crate) fn thumbnail(path: &std::path::Path) -> Result<String, String> {
    use std::io::Read;
    let mut data = vec![];
    let max = 24 * 1024 * 1024;
    std::fs::File::open(path)
        .map_err(invalid)?
        .take(max + 1)
        .read_to_end(&mut data)
        .map_err(invalid)?;
    if data.len() as u64 > max {
        return Err(INVALID.into());
    }
    let mut reader = image::ImageReader::new(std::io::Cursor::new(data))
        .with_guessed_format()
        .map_err(invalid)?;
    if !matches!(
        reader.format(),
        Some(image::ImageFormat::Jpeg | image::ImageFormat::Png)
    ) {
        return Err(INVALID.into());
    }
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    let image = reader
        .decode()
        .map_err(invalid)?
        .thumbnail(960, 540)
        .to_rgb8();
    for quality in [85, 65, 45] {
        let mut jpeg = vec![];
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, quality)
            .encode_image(&image)
            .map_err(invalid)?;
        if jpeg.len() <= 256 * 1024 {
            return Ok(STANDARD.encode(jpeg));
        }
    }
    Err(INVALID.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cover_and_requirements_round_trip() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("test.png");
        image::RgbImage::new(100, 75).save(&path).unwrap();
        let mut b:Bundle=serde_json::from_value(serde_json::json!({"formatVersion":1,"gameId":"eu4","info":{"id":"test","name":"Demo","version":"1","gameVersion":"1.37.*","requiredDlc":[{"id":"dlc/example/example.dlc","name":"Example"}],"defaultPackId":"x"},"packs":[{"id":"x","name":"Demo","mods":[]}]})).unwrap();
        let cover = thumbnail(&path).unwrap();
        b.info.cover_hash = Some(hash(&cover).unwrap());
        b.cover = Some(cover);
        let bytes = super::super::encode(&b).unwrap();
        let restored = super::super::read(bytes, "eu4").unwrap();
        assert_eq!(restored.cover, b.cover);
        assert_eq!(restored.info.required_dlc[0].name, "Example");
        assert_eq!(restored.info.game_version, "1.37.*");
        b.info.game_version = "*.*".into();
        assert!(b.validate("eu4").is_err());
        b.info.game_version = String::new();
        b.info.required_dlc[0].id = "../unsafe.dlc".into();
        assert!(b.validate("eu4").is_err());
        b.info.required_dlc.clear();
        b.cover = Some(STANDARD.encode("invalid"));
        assert!(b.validate("eu4").is_err());
        b.info.cover_hash = Some(hash(b.cover.as_ref().unwrap()).unwrap());
        assert!(b.validate("eu4").is_err());
    }
}
