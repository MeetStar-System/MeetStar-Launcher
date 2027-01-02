pub(crate) mod author;
pub(crate) mod metadata;
pub(crate) mod offline;
pub(crate) mod remote;
mod versions;
use super::{
    manifest,
    revisions::{Locks, Record},
    Kind, Modpack,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    io::{Cursor, Read, Write},
    path::Path,
};

const INVALID: &str = "MOD_INVALID: 无效的整合包或预设";
const LIMIT: u64 = 2 * 1024 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Info {
    pub id: String,
    pub name: String,
    pub version: String,
    pub default_pack_id: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub description: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub game_version: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub required_dlc: Vec<metadata::Dlc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cover_hash: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Origin {
    info: Info,
    preset: String,
    base: u64,
    #[serde(default, skip_serializing_if = "versions::Versions::empty")]
    versions: versions::Versions,
    #[serde(
        default,
        skip_serializing_if = "super::collection_settings::Settings::empty"
    )]
    pub(super) settings: super::collection_settings::Settings,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Preset {
    id: String,
    name: String,
    mods: Vec<String>,
    locks: Option<Locks>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Bundle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    cover: Option<String>,
    format_version: u8,
    game_id: String,
    info: Info,
    packs: Vec<Preset>,
}
fn key(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
}
fn label(s: &str, max: usize) -> bool {
    !s.is_empty() && s.trim() == s && s.chars().count() <= max && !s.chars().any(char::is_control)
}
fn invalid(e: impl std::fmt::Display) -> String {
    format!("MOD_INVALID: {e}")
}
impl Bundle {
    fn validate(&self, game: &str) -> Result<(), String> {
        metadata::validate(self)?;
        let i = &self.info;
        let mut ids = HashSet::new();
        if self.format_version != 1
            || self.game_id != game
            || !key(&i.id)
            || !label(&i.name, 100)
            || !label(&i.version, 64)
            || i.author.len() > 256
            || i.description.len() > 4096
            || self.packs.len() > 64
            || !self.packs.iter().any(|p| p.id == i.default_pack_id)
        {
            return Err(INVALID.into());
        }
        for p in &self.packs {
            let mut refs = HashSet::new();
            if !key(&p.id)
                || !ids.insert(&p.id)
                || !label(&p.name, 100)
                || p.mods.len() > 2000
                || p.mods.iter().any(|m| {
                    m.starts_with("builtin:")
                        || !refs.insert(m)
                        || m.len() > 512
                        || !m
                            .split_once(':')
                            .is_some_and(|(s, id)| manifest::valid_reference(game, s, id))
                })
                || p.locks.as_ref().is_some_and(|l| {
                    l.len() != p.mods.len()
                        || p.mods
                            .iter()
                            .any(|m| !l.get(m).is_some_and(|h| super::content::is_hash(h)))
                })
            {
                return Err(INVALID.into());
            }
        }
        Ok(())
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Header {
    format_version: u8,
    game_id: String,
    info: Info,
    packs: Vec<String>,
}

fn read(bytes: Vec<u8>, game: &str) -> Result<Bundle, String> {
    if bytes.len() as u64 > LIMIT {
        return Err(INVALID.into());
    }
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(invalid)?;
    if zip.len() > 67 {
        return Err(INVALID.into());
    }
    let mut files = BTreeMap::new();
    let mut left = LIMIT;
    for index in 0..zip.len() {
        let file = zip.by_index(index).map_err(invalid)?;
        let name = file.name().map_err(invalid)?.into_owned();
        let mut data = vec![];
        file.take(left + 1)
            .read_to_end(&mut data)
            .map_err(invalid)?;
        left = left.checked_sub(data.len() as u64).ok_or(INVALID)?;
        if files.insert(name, data).is_some() {
            return Err(INVALID.into());
        }
    }
    let h: Header =
        serde_json::from_slice(&files.remove("manifest.json").ok_or(INVALID)?).map_err(invalid)?;
    let resources: Vec<String> =
        serde_json::from_slice(&files.remove("mods.json").ok_or(INVALID)?).map_err(invalid)?;
    let mut packs = vec![];
    let mut expanded = LIMIT;
    for id in h.packs {
        if !key(&id) {
            return Err(INVALID.into());
        }
        let mut p: Preset =
            serde_json::from_slice(&files.remove(&format!("packs/{id}.json")).ok_or(INVALID)?)
                .map_err(invalid)?;
        if p.id != id {
            return Err(INVALID.into());
        }
        for m in &mut p.mods {
            let index = m.parse::<usize>().map_err(invalid)?;
            let resource = resources.get(index).ok_or(INVALID)?;
            expanded = expanded.checked_sub(resource.len() as u64).ok_or(INVALID)?;
            *m = resource.clone();
        }
        packs.push(p);
    }
    let b = Bundle {
        cover: files.remove("assets/cover.jpg").map(|b| STANDARD.encode(b)),
        format_version: h.format_version,
        game_id: h.game_id,
        info: h.info,
        packs,
    };
    b.validate(game)?;
    let used: HashSet<_> = b.packs.iter().flat_map(|p| p.mods.iter()).collect();
    if !files.is_empty()
        || used.len() != resources.len()
        || resources.iter().collect::<HashSet<_>>() != used
    {
        return Err(INVALID.into());
    }
    Ok(b)
}
pub(crate) fn open(path: &Path, game: &str) -> Result<Bundle, String> {
    let mut bytes = vec![];
    std::fs::File::open(path)
        .map_err(invalid)?
        .take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(invalid)?;
    read(bytes, game)
}
fn encode(b: &Bundle) -> Result<Vec<u8>, String> {
    b.validate(&b.game_id)?;
    let mut zip = zip::ZipWriter::new(Cursor::new(vec![]));
    let mut write = |name: String, data: Vec<u8>| -> Result<(), String> {
        zip.start_file(name, zip::write::SimpleFileOptions::default())
            .map_err(invalid)?;
        zip.write_all(&data).map_err(invalid)
    };
    let h = Header {
        format_version: 1,
        game_id: b.game_id.clone(),
        info: b.info.clone(),
        packs: b.packs.iter().map(|p| p.id.clone()).collect(),
    };
    write(
        "manifest.json".into(),
        serde_json::to_vec(&h).map_err(invalid)?,
    )?;
    if let Some(cover) = &b.cover {
        write(
            "assets/cover.jpg".into(),
            STANDARD.decode(cover).map_err(invalid)?,
        )?;
    }
    let mut resources = vec![];
    let mut indices = BTreeMap::new();
    for mut p in b.packs.clone() {
        for m in &mut p.mods {
            let index = indices.entry(m.clone()).or_insert_with(|| {
                resources.push(m.clone());
                resources.len() - 1
            });
            *m = index.to_string();
        }
        write(
            format!("packs/{}.json", p.id),
            serde_json::to_vec(&p).map_err(invalid)?,
        )?;
    }
    write(
        "mods.json".into(),
        serde_json::to_vec(&resources).map_err(invalid)?,
    )?;
    let bytes = zip.finish().map_err(invalid)?.into_inner();
    read(bytes.clone(), &b.game_id)?;
    Ok(bytes)
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Row<'a> {
    id: &'a str,
    name: &'a str,
    mods: &'a [String],
    origin: Option<&'a Origin>,
    modified: bool,
    locked: bool,
    cached: bool,
}
fn list(records: &[Record]) -> Result<serde_json::Value, String> {
    let rows: Vec<_> = records
        .iter()
        .map(|r| Row {
            id: &r.id,
            name: &r.pack.name,
            mods: &r.pack.mod_ids,
            origin: r.origin.as_ref(),
            locked: r.current().locks.is_some(),
            cached: r.current().locks.as_ref().is_some_and(|l| {
                l.values().all(|h| {
                    super::revisions::object_dir()
                        .join(h)
                        .join("effective.mod")
                        .is_file()
                })
            }),
            modified: r
                .origin
                .as_ref()
                .is_some_and(|o| o.base != r.current().number),
        })
        .collect();
    let digest = format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(records).map_err(invalid)?)
    );
    Ok(serde_json::json!({"rows":rows,"digest":digest,"covers":metadata::covers(records)}))
}
fn unique(records: &[Record], label: &str) -> String {
    for n in 1.. {
        let suffix = if n == 1 {
            String::new()
        } else {
            format!(" ({n})")
        };
        let name = format!(
            "{}{}",
            label
                .chars()
                .take(100 - suffix.len())
                .collect::<String>()
                .trim_end(),
            suffix
        );
        if !records
            .iter()
            .any(|r| r.pack.name.eq_ignore_ascii_case(&name))
        {
            return name;
        }
    }
    unreachable!()
}
fn replace(records: &mut Vec<Record>, id: &str, bundle: Option<Bundle>) {
    let mut settings = super::collection_settings::Settings::default();
    let mut old = BTreeMap::new();
    let mut kept = vec![];
    for mut r in records.drain(..) {
        if let Some(o) = r.origin.as_ref().filter(|o| o.info.id == id) {
            settings = o.settings.clone();
            if o.base == r.current().number {
                old.insert(o.preset.clone(), r);
                continue;
            }
            // A locally edited preset survives replacement and removal as an independent pack.
            r.origin = None;
        }
        kept.push(r);
    }
    *records = kept;
    if let Some(b) = bundle {
        for p in b.packs {
            let name = unique(records, &format!("{} · {}", b.info.name, p.name));
            let mut r = if let Some(mut r) = old.remove(&p.id) {
                let mut pack = r.pack.clone();
                pack.name = name;
                pack.mod_ids = p.mods;
                if pack != r.pack || p.locks != r.current().locks {
                    r.append(pack, p.locks)
                }
                r
            } else {
                let mut r = Record::new(Modpack {
                    name,
                    mod_ids: p.mods,
                });
                r.history[0].locks = p.locks;
                r
            };
            r.origin = Some(Origin {
                info: b.info.clone(),
                preset: p.id,
                base: r.current().number,
                versions: Default::default(),
                settings: settings.clone(),
            });
            records.push(r);
        }
    }
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub(crate) enum Request {
    Author {
        operation: author::Action,
    },
    List,
    Environment,
    Transfer {
        hash: String,
        cancel: bool,
    },
    Discard {
        token: String,
    },
    Source {
        digest: String,
        id: String,
        source: String,
    },
    Check {
        digest: String,
        id: String,
        download: Option<String>,
    },
    History {
        digest: String,
        id: String,
        hash: String,
    },
    Settings {
        digest: String,
        id: String,
        settings: super::collection_settings::Settings,
    },
    PickCover,
    Preview,
    Install {
        digest: String,
        bundle: Bundle,
        token: Option<String>,
    },
    Remove {
        digest: String,
        id: String,
    },
    Copy {
        digest: String,
        id: String,
    },
    Export {
        digest: String,
        info: Info,
        ids: Vec<String>,
        cover: Option<String>,
        #[serde(default)]
        offline: bool,
    },
}
#[cfg(test)]
fn execute(kind: Kind, request: Request, path: Option<&Path>) -> Result<serde_json::Value, String> {
    run(kind, request, path, None)
}
pub(crate) fn run(
    kind: Kind,
    request: Request,
    path: Option<&Path>,
    stage: Option<offline::Staged>,
) -> Result<serde_json::Value, String> {
    if let Request::Author { operation } = request {
        return author::run(kind, operation, path);
    }
    let mut records = super::load_records(&super::packs_path(kind))?;
    let state = list(&records)?;
    let previous = versions::hashes(&records);
    let digest = match &request {
        Request::List => return Ok(state),
        Request::Author { .. }
        | Request::Transfer { .. }
        | Request::Discard { .. }
        | Request::PickCover
        | Request::Environment
        | Request::Preview => return Err(INVALID.into()),
        Request::Check { digest, .. }
        | Request::Source { digest, .. }
        | Request::History { digest, .. }
        | Request::Settings { digest, .. }
        | Request::Install { digest, .. }
        | Request::Remove { digest, .. }
        | Request::Copy { digest, .. }
        | Request::Export { digest, .. } => digest,
    };
    if state["digest"].as_str() != Some(digest) {
        return Err("MOD_INVALID: 模组包已变更，请刷新".into());
    }
    match request {
        Request::Source { id, source, .. } => {
            versions::find(&records, &id)?;
            if !source.is_empty() {
                remote::endpoint(&source)?;
            }
            for o in records
                .iter_mut()
                .filter_map(|r| r.origin.as_mut())
                .filter(|o| o.info.id == id)
            {
                o.versions.source = source.clone();
            }
        }
        Request::Check { id, download, .. } => {
            return remote::check(
                versions::find(&records, &id)?,
                kind.storage_id(),
                download.as_deref(),
            )
        }
        Request::History { id, hash, .. } => {
            let bundle = versions::restore(
                &versions::root(),
                versions::find(&records, &id)?,
                kind.storage_id(),
                &hash,
            )?;
            return serde_json::to_value(bundle).map_err(invalid);
        }
        Request::Install { bundle, token, .. } => {
            bundle.validate(kind.storage_id())?;
            if token.is_some() != stage.is_some() {
                return Err(INVALID.into());
            }
            if let Some(stage) = stage {
                stage.publish()?
            }
            metadata::store(&bundle)?;
            let id = bundle.info.id.clone();
            let versions = versions::advance(&versions::root(), &records, &bundle)?;
            replace(&mut records, &id, Some(bundle));
            for o in records
                .iter_mut()
                .filter_map(|r| r.origin.as_mut())
                .filter(|o| o.info.id == id)
            {
                o.versions = versions.clone();
            }
        }
        Request::Settings { id, settings, .. } => {
            let mut found = false;
            for origin in records
                .iter_mut()
                .filter_map(|r| r.origin.as_mut())
                .filter(|o| o.info.id == id)
            {
                origin.settings = settings.clone();
                found = true;
            }
            if !found {
                return Err(INVALID.into());
            }
        }
        Request::Remove { id, .. } => replace(&mut records, &id, None),
        Request::Copy { id, .. } => {
            let source = records.iter().find(|r| r.id == id).ok_or(INVALID)?;
            let mut pack = source.pack.clone();
            pack.name = unique(&records, &pack.name);
            let mut r = Record::new(pack);
            r.history[0].locks = source.current().locks.clone();
            records.push(r);
        }
        Request::Export {
            mut info,
            ids,
            offline,
            cover,
            ..
        } => {
            let mut packs = vec![];
            for id in ids {
                let r = records.iter().find(|r| r.id == id).ok_or(INVALID)?;
                packs.push(Preset {
                    id,
                    name: r.pack.name.clone(),
                    mods: r.pack.mod_ids.clone(),
                    locks: r.current().locks.clone(),
                });
            }
            info.cover_hash = cover.as_deref().map(metadata::hash).transpose()?;
            let bundle = Bundle {
                cover,
                format_version: 1,
                game_id: kind.storage_id().into(),
                info,
                packs,
            };
            write_bundle(path.ok_or(INVALID)?, &bundle, offline)?;
            return Ok(state);
        }
        _ => return Err(INVALID.into()),
    }
    super::persist_records(kind, &records)?;
    for hash in previous.difference(&versions::hashes(&records)) {
        let _ = std::fs::remove_file(versions::root().join(hash));
    }
    list(&records)
}

fn write_bundle(path: &Path, bundle: &Bundle, include_files: bool) -> Result<(), String> {
    if !path
        .extension()
        .is_some_and(|s| s.eq_ignore_ascii_case("mslpack"))
    {
        return Err(INVALID.into());
    }
    let bytes = encode(bundle)?;
    if include_files {
        offline::write(path, &bytes, bundle, &super::revisions::object_dir())
    } else {
        super::atomic_write(path, &bytes).map_err(|e| format!("MOD_IO: {e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Bundle {
        serde_json::from_value(serde_json::json!({"formatVersion":1,"gameId":"hoi4","info":{"id":"demo","name":"Example","version":"1","defaultPackId":"a"},"packs":[{"id":"a","name":"Base","mods":["steam:2","steam:1"]},{"id":"b","name":"Base","mods":["steam:1"]}]})).unwrap()
    }
    #[test]
    fn local_choices_survive_author_update_and_stay_out_of_exports() {
        let mut rows = vec![];
        replace(&mut rows, "demo", Some(sample()));
        let settings = super::super::collection_settings::Settings {
            debug: Some(true),
            dlc: [("dlc/a.dlc".into(), false)].into(),
        };
        for row in &mut rows {
            row.origin.as_mut().unwrap().settings = settings.clone();
        }
        let mut update = sample();
        update.packs[1].id = "new".into();
        replace(&mut rows, "demo", Some(update));
        assert!(rows
            .iter()
            .all(|r| r.origin.as_ref().unwrap().settings == settings));
        let info = &rows[0].origin.as_ref().unwrap().info;
        assert!(!serde_json::to_string(info).unwrap().contains("dlc/a.dlc"));
    }

    #[test]
    fn history_restores_removed_presets_and_rejects_corruption() {
        let root = tempfile::tempdir().unwrap();
        let mut rows = vec![];
        replace(&mut rows, "demo", Some(sample()));
        let mut edited = rows[0].pack.clone();
        edited.mod_ids.clear();
        rows[0].append(edited, None);
        let mut next = sample();
        next.info.version = "2".into();
        next.packs.pop();
        let versions = versions::advance(root.path(), &rows, &next).unwrap();
        assert_eq!(versions.history.len(), 1);
        let hash = versions.history[0].hash.clone();
        replace(&mut rows, "demo", Some(next));
        let origin = rows.iter_mut().find_map(|r| r.origin.as_mut()).unwrap();
        origin.versions = versions;
        let old = versions::restore(root.path(), origin, "hoi4", &hash).unwrap();
        assert_eq!(old.packs.len(), 2);
        assert_eq!(old.packs[0].mods, sample().packs[0].mods);
        assert!(versions::restore(root.path(), origin, "eu4", &hash).is_err());
        std::fs::write(root.path().join(&hash), b"bad").unwrap();
        assert!(versions::restore(root.path(), origin, "hoi4", &hash).is_err());
    }

    #[test]
    fn shared_resources_round_trip() {
        let bytes = encode(&sample()).unwrap();
        assert!(read(bytes.clone(), "eu4").is_err());
        let b = read(bytes, "hoi4").unwrap();
        assert_eq!(b.packs[0].mods, ["steam:2", "steam:1"]);
        assert_eq!(b.packs[1].mods, ["steam:1"]);
    }
    #[test]
    fn inserting_same_name_before_existing_preset_keeps_unique_names() {
        let mut rows = vec![];
        replace(&mut rows, "demo", Some(sample()));
        let mut next = sample();
        next.packs[0].id = "new".into();
        next.info.default_pack_id = "new".into();
        next.packs.swap(0, 1);
        replace(&mut rows, "demo", Some(next));
        assert_ne!(rows[0].pack.name, rows[1].pack.name);
    }
    #[test]
    fn reject_duplicate_and_invalid_refs() {
        let mut b = sample();
        b.packs[1].id = "a".into();
        assert!(encode(&b).is_err());
        b.packs[1].id = "b".into();
        b.packs[1].mods = vec!["local:../bad.mod".into()];
        assert!(encode(&b).is_err());
    }
    #[test]
    fn update_preserves_edits_and_history() {
        let mut rows = vec![];
        replace(&mut rows, "demo", Some(sample()));
        assert_ne!(rows[0].pack.name, rows[1].pack.name);
        let mut edit = rows[1].pack.clone();
        edit.mod_ids.push("steam:3".into());
        rows[1].append(edit.clone(), None);
        let mut b = sample();
        b.packs[0].mods.reverse();
        replace(&mut rows, "demo", Some(b));
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[1].current().number, 2);
        replace(&mut rows, "demo", None);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].pack, edit);
        assert!(rows[0].origin.is_none());
    }

    #[test]
    #[cfg(windows)]
    fn isolated_collection_lifecycle() {
        if std::env::var_os("MSL_TEST_COLLECTION_ROOT").is_none() {
            let dir = tempfile::tempdir().unwrap();
            assert!(std::process::Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "domain::mods::collections::tests::isolated_collection_lifecycle"
                ])
                .env("LOCALAPPDATA", dir.path())
                .env("MSL_TEST_COLLECTION_ROOT", dir.path())
                .current_dir(dir.path())
                .status()
                .unwrap()
                .success());
            return;
        }
        let root = std::env::current_dir().unwrap();
        assert_eq!(
            super::super::config::default_directory(),
            root.join("MeetStar-Launcher")
        );
        let kind = Kind::Paradox(super::super::adapters::HOI4);
        let before = execute(kind, Request::List, None).unwrap();
        let command =
            serde_json::json!({"action":"install","digest":before["digest"],"bundle":sample()});
        let after = execute(kind, serde_json::from_value(command.clone()).unwrap(), None).unwrap();
        assert!(execute(kind, serde_json::from_value(command).unwrap(), None).is_err());
        assert_eq!(after, execute(kind, Request::List, None).unwrap());
        let path = root.join("test.mslpack");
        let ids: Vec<_> = after["rows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["id"].as_str().unwrap().to_owned())
            .collect();
        let mut info = sample().info;
        info.default_pack_id = ids[0].clone();
        let digest = after["digest"].as_str().unwrap().to_owned();
        execute(
            kind,
            Request::Export {
                digest: digest.clone(),
                ids,
                offline: false,
                cover: None,
                info,
            },
            Some(&path),
        )
        .unwrap();
        let restored = open(&path, "hoi4").unwrap();
        assert_eq!(restored.packs[0].mods, sample().packs[0].mods);
        let copied = execute(
            kind,
            Request::Copy {
                digest,
                id: after["rows"][0]["id"].as_str().unwrap().into(),
            },
            None,
        )
        .unwrap();
        let final_state = execute(
            kind,
            Request::Remove {
                digest: copied["digest"].as_str().unwrap().into(),
                id: "demo".into(),
            },
            None,
        )
        .unwrap();
        assert_eq!(final_state["rows"].as_array().unwrap().len(), 1);
        assert!(final_state["rows"][0]["origin"].is_null());
    }
}
