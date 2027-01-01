//! 共用游戏设置中的独立 DLC 与都市天际线内置选项。只接受当前扫描的标识，
//! 在游戏库锁内复核配置与文件修订，不从前端接收路径或授权信息。

use super::{atomic_write, cgsf, cs, descriptor, game_config, paradox, require_game, Kind};
use crate::domain::library::Library;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{collections::HashSet, fs, path::Path};

#[derive(Deserialize)]
pub(crate) struct Change {
    revision: String,
    enabled: Vec<String>,
}
#[derive(Serialize)]
pub(crate) struct Options {
    revision: String,
    items: Vec<Item>,
}
#[derive(Serialize)]
struct Item {
    id: String,
    name: String,
    source: &'static str,
    enabled: Option<bool>,
    #[serde(rename = "iconPath", skip_serializing_if = "Option::is_none")]
    icon_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    category: Option<String>,
}

fn io(e: impl std::fmt::Display) -> String {
    format!("MOD_IO: {e}")
}

impl Options {
    fn new(items: Vec<Item>, previous: Option<&[u8]>) -> Result<Self, String> {
        let mut hash = Sha256::new();
        hash.update(serde_json::to_vec(&items).map_err(io)?);
        if let Some(bytes) = previous {
            hash.update(bytes);
        }
        Ok(Self {
            items,
            revision: format!("{:x}", hash.finalize()),
        })
    }

    fn check(&self, change: &Change) -> Result<(), String> {
        if self.revision != change.revision {
            return Err("GAME_SETTINGS_CHANGED: 配置已变化，请刷新".into());
        }
        let allowed: HashSet<_> = self
            .items
            .iter()
            .filter(|item| item.enabled.is_some())
            .map(|item| &item.id)
            .collect();
        let mut seen = HashSet::new();
        if allowed.is_empty()
            || change.enabled.len() > allowed.len()
            || change
                .enabled
                .iter()
                .any(|id| !allowed.contains(id) || !seen.insert(id))
        {
            return Err("MOD_INVALID: 选项无效".into());
        }
        Ok(())
    }
}

fn directory(path: &Path) -> Result<bool, String> {
    match fs::symlink_metadata(path) {
        Ok(meta) => Ok(meta.is_dir() && !meta.is_symlink()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(io(e)),
    }
}

pub(super) fn editable_ids(exe: &Path) -> Result<HashSet<String>, String> {
    Ok(
        descriptors(exe.parent().ok_or("MOD_INVALID: 游戏目录无效")?, &[])?
            .into_iter()
            .filter(|item| item.enabled.is_some())
            .map(|item| item.id)
            .collect(),
    )
}

fn descriptors(root: &Path, disabled: &[String]) -> Result<Vec<Item>, String> {
    let mut items = Vec::new();
    for source in ["dlc", "builtin_dlc", "integrated_dlc"] {
        let folder = root.join(source);
        if !directory(&folder)? {
            continue;
        }
        for dir in paradox::children(&folder)? {
            if !directory(&dir)? {
                continue;
            }
            for path in paradox::children(&dir)? {
                if !path
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("dlc"))
                    || !path.symlink_metadata().map_err(io)?.is_file()
                {
                    continue;
                }
                let id = path
                    .strip_prefix(root)
                    .map_err(io)?
                    .to_str()
                    .ok_or("MOD_IO: DLC 路径编码无效")?
                    .replace('\\', "/");
                let (_, mut fields) = descriptor::read(&path).map_err(io)?;
                let name = fields
                    .remove("name")
                    .filter(|n| !n.trim().is_empty())
                    .unwrap_or_else(|| id.clone());
                let enabled =
                    (source == "dlc").then(|| !disabled.iter().any(|v| v.replace('\\', "/") == id));
                items.push(Item {
                    id,
                    name,
                    category: fields
                        .remove("category")
                        .map(|value| value.trim().to_owned())
                        .filter(|value| !value.is_empty()),
                    icon_path: super::local_icon(&dir, fields.get("picture").map(String::as_str)),
                    source,
                    enabled,
                });
            }
        }
    }
    Ok(items)
}

fn dlcs(
    root: &Path,
    dir: &Path,
    change: Option<Change>,
    guard: impl FnOnce() -> Result<(), String>,
) -> Result<Options, String> {
    let path = dir.join("dlc_load.json");
    let previous = paradox::read_optional(&path)?;
    let mut config: Value = match &previous {
        Some(bytes) => {
            serde_json::from_slice(bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(bytes))
                .map_err(io)?
        }
        None => json!({"enabled_mods":[],"disabled_dlcs":[]}),
    };
    let object = config.as_object_mut().ok_or("MOD_IO: 加载配置损坏")?;
    let mut disabled: Vec<String> =
        serde_json::from_value(object.get("disabled_dlcs").cloned().unwrap_or(json!([])))
            .map_err(io)?;
    let mut options = Options::new(descriptors(root, &disabled)?, previous.as_deref())?;
    let Some(change) = change else {
        return Ok(options);
    };
    options.check(&change)?;
    for item in &mut options.items {
        let Some(current) = item.enabled.as_mut() else {
            continue;
        };
        let enabled = change.enabled.contains(&item.id);
        if enabled == *current {
            continue;
        }
        if enabled {
            disabled.retain(|id| id.replace('\\', "/") != item.id)
        } else {
            disabled.push(item.id.clone())
        }
        *current = enabled;
    }
    object.insert("disabled_dlcs".into(), json!(disabled));
    let bytes = serde_json::to_vec_pretty(&config).map_err(io)?;
    guard()?;
    if paradox::read_optional(&path)? != previous {
        return Err("GAME_SETTINGS_CHANGED: 配置已变化，请刷新".into());
    }
    if let Some(original) = previous {
        atomic_write(&dir.join("dlc_load.json.msl.bak"), &original).map_err(io)?;
    }
    atomic_write(&path, &bytes).map_err(io)?;
    Options::new(options.items, Some(&bytes))
}

/// 读取当前配置来源。游戏运行、独立配置或修订失效时拒绝应用。
pub(crate) fn query(
    lib: &mut Library,
    game: &str,
    documents: &Path,
    change: Option<Change>,
    ensure_stopped: impl FnOnce(&str) -> Result<(), String>,
) -> Result<Options, String> {
    let (item, kind) = require_game(lib, game)?;
    let executable = item.executable_path.clone();
    let path = Path::new(&executable);
    if !path.is_absolute() || !path.is_file() {
        return Err("EXECUTABLE_NOT_FOUND: 游戏文件不存在".into());
    }
    if change.is_some() {
        game_config::ensure_writable(lib)?;
    }
    let dir = game_config::directory(lib, kind, documents)?;
    match kind {
        Kind::Paradox(_) => dlcs(
            path.parent().ok_or("MOD_INVALID: 游戏目录无效")?,
            &dir,
            change,
            || ensure_stopped(&executable),
        ),
        Kind::Cities => {
            let entries = cs::builtins(path)?;
            let config = dir.join("userGameState.cgs");
            let read = || {
                let (document, bytes) = cgsf::load(&config)?;
                let ids = cs::enabled_ids(&document, &entries)?;
                let items = entries
                    .iter()
                    .map(|entry| Item {
                        id: entry.info.id.clone(),
                        name: entry.info.name.clone(),
                        source: "cities",
                        icon_path: None,
                        category: None,
                        enabled: Some(ids.contains(&entry.info.id)),
                    })
                    .collect();
                Ok::<_, String>((Options::new(items, bytes.as_deref())?, ids))
            };
            let (options, ids) = read()?;
            if let Some(change) = change {
                options.check(&change)?;
                cs::ensure_stopped()?;
                cs::apply_checked(
                    &change.enabled,
                    &entries,
                    Some(&ids),
                    config.clone(),
                    cs::ensure_stopped,
                )?;
                return Ok(read()?.0);
            }
            Ok(options)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "通过 MSL_TEST_GAME 指定安装路径，只读核对 DLC"]
    fn installed_dlcs() {
        let root = std::path::PathBuf::from(std::env::var_os("MSL_TEST_GAME").unwrap());
        let items = descriptors(&root, &[]).unwrap();
        assert!(!items.is_empty());
        assert!(items.iter().all(|item| !item.name.is_empty()));
        eprintln!(
            "{} entries, {} images, {} switches",
            items.len(),
            items.iter().filter(|item| item.icon_path.is_some()).count(),
            items.iter().filter(|item| item.enabled.is_some()).count()
        );
    }

    #[test]
    fn dlc_changes_preserve_mods_unknown_fields_and_reject_stale_changes() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        for source in ["dlc", "builtin_dlc", "integrated_dlc"] {
            let folder = dir.join(source).join("sample");
            fs::create_dir_all(&folder).unwrap();
            let category = match source {
                "dlc" => r#"category="unit_pack""#,
                "builtin_dlc" => "category = custom_type",
                _ => "",
            };
            fs::write(
                folder.join("demo.dlc"),
                format!("name=\"Example\"\n{category}"),
            )
            .unwrap();
        }
        let path = dir.join("dlc_load.json");
        let original = br#"{"enabled_mods":["b","a"],"disabled_dlcs":["unknown"],"other":12}"#;
        fs::write(&path, original).unwrap();
        let list = dlcs(dir, dir, None, || Ok(())).unwrap();
        assert_eq!(list.items.len(), 3);
        assert_eq!(list.items[1].enabled, None);
        let change = || {
            Some(Change {
                revision: list.revision.clone(),
                enabled: vec![],
            })
        };
        let result = dlcs(dir, dir, change(), || Ok(())).unwrap();
        assert_eq!(result.items[0].category.as_deref(), Some("unit_pack"));
        assert_eq!(result.items[1].category.as_deref(), Some("custom_type"));
        assert_eq!(result.items[2].category, None);
        assert!(dlcs(dir, dir, change(), || Ok(())).is_err());
        assert_eq!(
            fs::read(dir.join("dlc_load.json.msl.bak")).unwrap(),
            original
        );
        let value: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(value["enabled_mods"], json!(["b", "a"]));
        assert_eq!(value["other"], 12);
        assert_eq!(
            value["disabled_dlcs"],
            json!(["unknown", "dlc/sample/demo.dlc"])
        );
        dlcs(
            dir,
            dir,
            Some(Change {
                revision: result.revision,
                enabled: vec![result.items[0].id.clone()],
            }),
            || Ok(()),
        )
        .unwrap();
        let value: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(value["disabled_dlcs"], json!(["unknown"]));
        fs::write(path, "{").unwrap();
        assert!(dlcs(dir, dir, None, || Ok(())).is_err());
    }
}
