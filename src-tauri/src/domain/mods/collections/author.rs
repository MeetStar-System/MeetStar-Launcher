use super::{invalid, metadata, versions, Bundle, Kind, Preset, INVALID};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

const MAX: u64 = 24 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Project {
    bundle: Bundle,
    offline: bool,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub(crate) enum Action {
    List,
    Open {
        id: String,
    },
    Save {
        project: Project,
        revision: Option<String>,
    },
    Delete {
        id: String,
        revision: String,
    },
    Export {
        id: String,
        revision: String,
    },
    Preset {
        id: String,
    },
    FromInstalled {
        id: String,
    },
}
fn hash(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))
}
fn file(root: &Path, id: &str) -> PathBuf {
    root.join(format!("{}.json", hash(id.as_bytes())))
}
fn read(path: &Path) -> Result<Vec<u8>, String> {
    let meta = fs::symlink_metadata(path).map_err(invalid)?;
    if !meta.is_file() || meta.len() > MAX {
        return Err(INVALID.into());
    }
    let mut bytes = vec![];
    fs::File::open(path)
        .map_err(invalid)?
        .take(MAX + 1)
        .read_to_end(&mut bytes)
        .map_err(invalid)?;
    if bytes.len() as u64 > MAX {
        return Err(INVALID.into());
    }
    Ok(bytes)
}
fn load(root: &Path, game: &str, id: &str) -> Result<(Project, String), String> {
    let bytes = read(&file(root, id))?;
    let project: Project = serde_json::from_slice(&bytes).map_err(invalid)?;
    if project.bundle.info.id != id {
        return Err(INVALID.into());
    }
    project.bundle.validate(game)?;
    Ok((project, hash(&bytes)))
}
fn check(root: &Path, id: &str, expected: Option<&str>) -> Result<(), String> {
    let path = file(root, id);
    let current = if path.try_exists().map_err(invalid)? {
        Some(hash(&read(&path)?))
    } else {
        None
    };
    if current.as_deref() != expected {
        return Err("MOD_INVALID: 项目已存在或内容已变化".into());
    }
    Ok(())
}
fn save(
    root: &Path,
    game: &str,
    project: &mut Project,
    revision: Option<&str>,
) -> Result<String, String> {
    let b = &mut project.bundle;
    b.info.cover_hash = b.cover.as_deref().map(metadata::hash).transpose()?;
    b.validate(game)?;
    let bytes = serde_json::to_vec(project).map_err(invalid)?;
    if bytes.len() as u64 > MAX {
        return Err(INVALID.into());
    }
    let id = &project.bundle.info.id;
    check(root, id, revision)?;
    super::super::atomic_write(&file(root, id), &bytes).map_err(|e| format!("MOD_IO: {e}"))?;
    Ok(hash(&bytes))
}
fn list(root: &Path, game: &str) -> Result<Value, String> {
    let mut projects = vec![];
    let mut damaged = 0;
    if root.try_exists().map_err(invalid)? {
        for entry in fs::read_dir(root).map_err(invalid)? {
            let path = entry.map_err(invalid)?.path();
            if path.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            let Ok(bytes) = read(&path) else {
                damaged += 1;
                continue;
            };
            let Ok(p) = serde_json::from_slice::<Project>(&bytes) else {
                damaged += 1;
                continue;
            };
            let info = p.bundle.info;
            if p.bundle.game_id != game || path != file(root, &info.id) {
                damaged += 1;
                continue;
            }
            projects.push(json!({"id":info.id,"name":info.name,"version":info.version,"count":p.bundle.packs.len(),"revision":hash(&bytes)}));
        }
    }
    projects.sort_by(|a, b| {
        a["name"]
            .as_str()
            .cmp(&b["name"].as_str())
            .then_with(|| a["id"].as_str().cmp(&b["id"].as_str()))
    });
    Ok(json!({"gameId":game,"projects":projects,"damaged":damaged}))
}

pub(crate) fn run(kind: Kind, action: Action, target: Option<&Path>) -> Result<Value, String> {
    let root = crate::domain::config::default_directory()
        .join("modpacks/projects")
        .join(kind.storage_id());
    run_in(&root, kind, action, target)
}
fn run_in(root: &Path, kind: Kind, action: Action, target: Option<&Path>) -> Result<Value, String> {
    let game = kind.storage_id();
    match action {
        Action::List => list(root, game),
        Action::Open { id } => {
            let (project, revision) = load(root, game, &id)?;
            Ok(json!({"project":project,"revision":revision}))
        }
        Action::Save {
            mut project,
            revision,
        } => {
            let revision = save(root, game, &mut project, revision.as_deref())?;
            Ok(json!({"project":project,"revision":revision}))
        }
        Action::Delete { id, revision } => {
            check(root, &id, Some(&revision))?;
            fs::remove_file(file(root, &id)).map_err(invalid)?;
            list(root, game)
        }
        Action::Export { id, revision } => {
            let (project, current) = load(root, game, &id)?;
            if current != revision {
                return Err(INVALID.into());
            }
            super::write_bundle(target.ok_or(INVALID)?, &project.bundle, project.offline)?;
            Ok(json!(true))
        }
        Action::Preset { id } => {
            let rows = super::super::load_records(&super::super::packs_path(kind))?;
            let r = rows.iter().find(|r| r.id == id).ok_or(INVALID)?;
            serde_json::to_value(Preset {
                id,
                name: r.pack.name.clone(),
                mods: r.pack.mod_ids.clone(),
                locks: r.current().locks.clone(),
            })
            .map_err(invalid)
        }
        Action::FromInstalled { id } => {
            let rows = super::super::load_records(&super::super::packs_path(kind))?;
            let origin = versions::find(&rows, &id)?;
            let bundle = if let Some(current) = &origin.versions.current {
                versions::restore(&versions::root(), origin, game, &current.hash)?
            } else {
                versions::legacy(&rows, origin, game)?
            };
            Ok(json!({"project":Project{bundle,offline:false},"revision":null}))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::super::adapters::{EU4, HOI4};
    use super::*;
    fn project() -> Project {
        serde_json::from_value(json!({"offline":false,"bundle":{
 "gameId":"hoi4","formatVersion":1,"info":{"name":"Demo","id":"demo","version":"1.0.0","defaultPackId":"full"},
 "packs":[{"id":"base","name":"Base","mods":["steam:1"]},{"id":"full","name":"Full","mods":["steam:2","steam:1"]}]
 }})).unwrap()
    }
    #[test]
    fn save_reopen_revise_and_export_keep_ids() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let kind = Kind::Paradox(HOI4);
        let id = "demo".to_string();
        let mut draft = project();
        let first = save(root, "hoi4", &mut draft, None).unwrap();
        assert!(save(root, "hoi4", &mut draft, None).is_err());
        let (mut next, revision) = load(root, "hoi4", &id).unwrap();
        assert_eq!(first, revision);
        next.bundle.info.version = "1.1.0".into();
        next.bundle.packs.swap(0, 1);
        next.bundle.packs[0].name = "Multiplayer".into();
        let current = save(root, "hoi4", &mut next, Some(&first)).unwrap();
        assert!(save(root, "hoi4", &mut draft, Some(&first)).is_err());
        assert!(run_in(
            root,
            kind,
            Action::Delete {
                id: id.clone(),
                revision: first.clone()
            },
            None
        )
        .is_err());
        let output = root.join("test.mslpack");
        assert!(run_in(
            root,
            kind,
            Action::Export {
                id: id.clone(),
                revision: first
            },
            Some(&output)
        )
        .is_err());
        assert!(!output.exists());
        run_in(
            root,
            kind,
            Action::Export {
                id: id.clone(),
                revision: current.clone(),
            },
            Some(&output),
        )
        .unwrap();
        let result = super::super::open(&output, "hoi4").unwrap();
        assert_eq!(result.info.default_pack_id, "full");
        assert_eq!(result.packs[0].id, "full");
        assert_eq!(result.packs[0].mods, ["steam:2", "steam:1"]);
        assert_eq!(result.info.version, "1.1.0");
        assert_eq!(result.packs[0].name, "Multiplayer");
        assert!(run_in(
            root,
            Kind::Paradox(EU4),
            Action::Open { id: id.clone() },
            None
        )
        .is_err());
        fs::write(root.join("broken.json"), b"{").unwrap();
        let summary = list(root, "hoi4").unwrap();
        assert_eq!(summary["projects"][0]["id"], "demo");
        assert_eq!(summary["damaged"], 1);
        let after = run_in(
            root,
            kind,
            Action::Delete {
                id,
                revision: current,
            },
            None,
        )
        .unwrap();
        assert!(after["projects"].as_array().unwrap().is_empty());
        assert!(output.is_file());
    }
    #[test]
    fn invalid_draft_never_replaces_valid_project() {
        let dir = tempfile::tempdir().unwrap();
        let mut draft = project();
        let first = save(dir.path(), "hoi4", &mut draft, None).unwrap();
        draft.bundle.info.default_pack_id = "removed".into();
        assert!(save(dir.path(), "hoi4", &mut draft, Some(&first)).is_err());
        assert_eq!(load(dir.path(), "hoi4", "demo").unwrap().1, first);
    }
}
