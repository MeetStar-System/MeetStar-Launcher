//! HOI4 本地描述文件与 Steam 创意工坊适配。仅在显式整合包启动时写入游戏用户目录。

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use md5::Digest;
use serde_json::{json, Value};

use super::{atomic_write, descriptor, InstalledMod, Modpack};
use crate::domain::steam;

const APP_ID: &str = "394360";
const GENERATED_MARKER: &str = "# MeetStar Launcher managed workshop descriptor\n";

pub(super) fn snapshot_entry(
    id: &str,
    hash: &str,
    path: PathBuf,
    details: descriptor::Details,
) -> Result<Entry, String> {
    let absolute = fs::canonicalize(&path).map_err(|e| format!("MOD_IO: {e}"))?;
    let absolute = absolute.to_str().ok_or("MOD_IO: 快照路径编码无效")?;
    let absolute = if let Some(network) = absolute.strip_prefix(r"\\?\UNC\") {
        format!("//{}", network.replace('\\', "/"))
    } else {
        absolute
            .strip_prefix(r"\\?\")
            .unwrap_or(absolute)
            .replace('\\', "/")
    };
    if absolute.contains(['"', '\n', '\r']) {
        return Err("MOD_IO: 快照路径含无效字符".into());
    }
    let source = id.split_once(':').map_or("local", |(source, _)| source);
    let info = info(id.into(), &details.fields, id, source, true);
    let unique = format!("{:x}", md5::Md5::digest(id.as_bytes()));
    Ok(Entry {
        info,
        reference: format!("mod/msl_locked_{unique}_{hash}.mod"),
        generated: Some(format!(
            "{GENERATED_MARKER}{}\npath=\"{absolute}\"\n",
            details.portable_text
        )),
        content: Some(path),
        details,
    })
}

pub(super) struct Entry {
    pub info: InstalledMod,
    pub(super) reference: String,
    pub(super) generated: Option<String>,
    pub(super) content: Option<PathBuf>,
    pub(super) details: descriptor::Details,
}

pub(super) fn data_dir(documents_dir: &Path) -> PathBuf {
    documents_dir
        .join("Paradox Interactive")
        .join("Hearts of Iron IV")
}

fn children(path: &Path) -> Result<Vec<PathBuf>, String> {
    let entries = match fs::read_dir(path) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("MOD_IO: {}: {e}", path.display())),
    };
    let mut paths = entries
        .map(|entry| entry.map(|entry| entry.path()))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("MOD_IO: {e}"))?;
    paths.sort();
    Ok(paths)
}

fn info(
    id: String,
    fields: &HashMap<String, String>,
    fallback: &str,
    source: &str,
    is_available: bool,
) -> InstalledMod {
    InstalledMod {
        id,
        name: fields
            .get("name")
            .filter(|name| !name.trim().is_empty())
            .cloned()
            .unwrap_or_else(|| fallback.to_string()),
        version: fields.get("version").cloned(),
        supported_version: fields.get("supported_version").cloned(),
        source: source.into(),
        is_available,
    }
}

fn workshop_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 20 && value.bytes().all(|byte| byte.is_ascii_digit())
}

fn local_entry(path: &Path, game_dir: &Path) -> Result<Option<Entry>, String> {
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("描述文件名无效")?;
    let (text, mut details) = descriptor::read_details(path)?;
    if text.starts_with(GENERATED_MARKER) {
        return Ok(None);
    }
    let fields = &details.fields;
    let remote_id = fields.get("remote_file_id").filter(|id| workshop_id(id));
    let available = fields
        .get("path")
        .is_some_and(|value| game_dir.join(value).is_dir())
        || fields
            .get("archive")
            .is_some_and(|value| game_dir.join(value).is_file());
    let paradox_id = file_name
        .strip_prefix("msl_paradox_")
        .and_then(|name| name.strip_suffix(".mod"))
        .filter(|id| super::manifest::numeric_id(id));
    let (id, source) = if let Some(id) = paradox_id {
        (format!("paradox:{id}"), "paradox")
    } else if file_name.starts_with("msl_local_") {
        (format!("local:{file_name}"), "local")
    } else {
        match remote_id {
            Some(id) => (format!("steam:{id}"), "steam"),
            None => (format!("local:{file_name}"), "local"),
        }
    };
    let content = fields
        .get("path")
        .map(|value| game_dir.join(value))
        .filter(|path| path.is_dir())
        .or_else(|| {
            fields
                .get("archive")
                .map(|value| game_dir.join(value))
                .filter(|path| path.is_file())
        });
    let info = info(id, fields, file_name, source, available);
    if let Some(root) = content.as_ref().filter(|path| path.is_dir()) {
        if let Ok((_, inner)) = descriptor::read_details(&root.join("descriptor.mod")) {
            if details.dependencies.is_none() {
                details.dependencies = inner.dependencies;
            }
        }
    }
    Ok(Some(Entry {
        info,
        reference: format!("mod/{file_name}"),
        generated: None,
        content,
        details,
    }))
}

fn workshop_entry(path: &Path) -> Result<Entry, String> {
    let id = path
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|id| workshop_id(id))
        .ok_or("创意工坊条目 ID 无效")?;
    let (text, details) = descriptor::read_details(&path.join("descriptor.mod"))?;
    let fields = &details.fields;
    let absolute = fs::canonicalize(path).map_err(|e| e.to_string())?;
    // 游戏描述文件使用普通绝对路径，Windows 的扩展长度前缀需要去除。
    let absolute = absolute.to_str().ok_or("创意工坊路径编码无效")?;
    let absolute = if let Some(network_path) = absolute.strip_prefix(r"\\?\UNC\") {
        format!("//{}", network_path.replace('\\', "/"))
    } else {
        absolute
            .strip_prefix(r"\\?\")
            .unwrap_or(absolute)
            .replace('\\', "/")
    };
    if absolute.contains(['"', '\n', '\r'])
        || fields.contains_key("path")
        || fields.contains_key("archive")
    {
        return Err("创意工坊描述文件含有不支持的路径字段".into());
    }
    let text = text.trim_start_matches('\u{feff}');
    Ok(Entry {
        info: info(format!("steam:{id}"), fields, id, "steam", true),
        reference: format!("mod/msl_workshop_{id}.mod"),
        generated: Some(format!("{GENERATED_MARKER}{text}\npath=\"{absolute}\"\n")),
        content: Some(path.to_path_buf()),
        details,
    })
}

fn collect_entries(
    game_dir: &Path,
    workshop_dirs: &[PathBuf],
) -> Result<(Vec<Entry>, Vec<String>), String> {
    let mut entries = Vec::new();
    let mut warnings = Vec::new();
    for path in children(&game_dir.join("mod"))? {
        if path
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("mod"))
            && path.is_file()
        {
            match local_entry(&path, game_dir) {
                Ok(Some(entry)) => entries.push(entry),
                Ok(None) => {}
                Err(e) => warnings.push(format!("{}: {e}", path.display())),
            }
        }
    }
    for workshop_dir in workshop_dirs {
        for path in children(workshop_dir)? {
            if !path.is_dir()
                || !path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(workshop_id)
            {
                continue;
            }
            match workshop_entry(&path) {
                Ok(entry) => entries.push(entry),
                Err(e) => warnings.push(format!("{}: {e}", path.display())),
            }
        }
    }
    // 优先使用有效的已注册描述文件；没有时使用创意工坊原始描述文件。
    entries.sort_by_key(|entry| (!entry.info.is_available, entry.generated.is_some()));
    let mut seen = HashSet::new();
    entries.retain(|entry| seen.insert(entry.info.id.clone()));
    entries.sort_by(|left, right| {
        left.info
            .name
            .to_lowercase()
            .cmp(&right.info.name.to_lowercase())
            .then(left.info.id.cmp(&right.info.id))
    });
    Ok((entries, warnings))
}

pub(super) fn scan(game_dir: &Path) -> Result<(Vec<Entry>, Vec<String>), String> {
    let workshop_dirs: Vec<_> = steam::libraries()
        .into_iter()
        .map(|library| {
            library
                .join("steamapps")
                .join("workshop")
                .join("content")
                .join(APP_ID)
        })
        .collect();
    collect_entries(game_dir, &workshop_dirs)
}

pub(super) struct AppliedConfig {
    pub(super) path: PathBuf,
    pub(super) previous: Option<Vec<u8>>,
}

impl AppliedConfig {
    /// 恢复启动前配置；恢复失败向调用方报告，备份仍保留。
    pub(super) fn restore(self) -> Result<(), String> {
        match self.previous {
            Some(bytes) => atomic_write(&self.path, &bytes),
            None => fs::remove_file(&self.path),
        }
        .map_err(|e| format!("MOD_IO: 恢复启动配置失败：{e}"))
    }
}

fn read_optional(path: &Path) -> Result<Option<Vec<u8>>, String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if !metadata.file_type().is_file() => {
            return Err(format!("MOD_IO: 配置路径不是普通文件：{}", path.display()))
        }
        Ok(_) => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("MOD_IO: {e}")),
    }
    fs::read(path).map(Some).map_err(|e| format!("MOD_IO: {e}"))
}

pub(super) fn apply_entries(
    game_dir: &Path,
    pack: &Modpack,
    entries: &[Entry],
) -> Result<AppliedConfig, String> {
    let by_id: HashMap<_, _> = entries
        .iter()
        .map(|entry| (entry.info.id.as_str(), entry))
        .collect();
    let selected = pack
        .mod_ids
        .iter()
        .map(|id| {
            by_id
                .get(id.as_str())
                .copied()
                .filter(|entry| entry.info.is_available)
                .ok_or_else(|| format!("MOD_MISSING: {id}"))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let path = game_dir.join("dlc_load.json");
    let previous = read_optional(&path)?;
    let mut config: Value = match &previous {
        Some(bytes) => {
            serde_json::from_slice(bytes).map_err(|e| format!("MOD_IO: dlc_load.json: {e}"))?
        }
        None => json!({"disabled_dlcs": [], "enabled_mods": []}),
    };
    let object = config
        .as_object_mut()
        .ok_or("MOD_IO: dlc_load.json 必须为对象")?;
    // 所有引用验证完成后才生成描述文件，且只覆盖带宿主标记的文件。
    let mut descriptors = Vec::new();
    for entry in &selected {
        if let Some(content) = &entry.generated {
            let target = game_dir.join(&entry.reference);
            if let Some(existing) = read_optional(&target)? {
                if !existing.starts_with(GENERATED_MARKER.as_bytes()) {
                    return Err(format!("MOD_IO: 描述文件已存在：{}", target.display()));
                }
            }
            descriptors.push((target, content));
        }
    }
    for (target, content) in descriptors {
        atomic_write(&target, content.as_bytes()).map_err(|e| format!("MOD_IO: {e}"))?;
    }
    object.insert(
        "enabled_mods".into(),
        json!(selected
            .iter()
            .map(|entry| &entry.reference)
            .collect::<Vec<_>>()),
    );
    if let Some(bytes) = &previous {
        atomic_write(&game_dir.join("dlc_load.json.msl.bak"), bytes)
            .map_err(|e| format!("MOD_IO: {e}"))?;
    }
    let bytes = serde_json::to_vec_pretty(&config).map_err(|e| format!("MOD_IO: {e}"))?;
    atomic_write(&path, &bytes).map_err(|e| format!("MOD_IO: {e}"))?;
    Ok(AppliedConfig { path, previous })
}

pub(super) fn apply(game_dir: &Path, pack: &Modpack) -> Result<AppliedConfig, String> {
    let (entries, _) = scan(game_dir)?;
    super::analysis::dependencies(&entries, &pack.mod_ids).launch_check()?;
    apply_entries(game_dir, pack, &entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn analyzes_dependencies_conflicts_and_preserves_snapshot() {
        let temp = tempfile::tempdir().unwrap();
        let game = temp.path().join("game");
        for (name, descriptor, bytes) in [
            ("base", "name=\"Base\" dependencies={}", "original"),
            (
                "addon",
                "name=\"Addon\" dependencies={\"Base\"} replace_path=\"common\"",
                "replacement",
            ),
        ] {
            let directory = game.join("mod").join(name);
            fs::create_dir_all(directory.join("common")).unwrap();
            fs::write(directory.join("common/example.txt"), bytes).unwrap();
            fs::write(
                game.join("mod").join(format!("{name}.mod")),
                format!("{descriptor}\npath=\"mod/{name}\"\n"),
            )
            .unwrap();
        }
        let (entries, _) = collect_entries(&game, &[]).unwrap();
        let addon = "local:addon.mod".to_string();
        let base = "local:base.mod".to_string();
        let report = super::super::analysis::dependencies(&entries, &[addon.clone()]);
        assert!(report.issues.iter().any(|issue| issue.kind == "notEnabled"));
        assert_eq!(
            report.suggested_order.unwrap(),
            [base.clone(), addon.clone()]
        );
        let pack = Modpack {
            name: "Test".into(),
            mod_ids: vec![base.clone(), addon.clone()],
        };
        let report = super::super::analysis::analyze(&entries, &pack.mod_ids);
        assert!(report
            .conflicts
            .iter()
            .any(|conflict| conflict.kind == "overwrite"));
        assert!(report
            .conflicts
            .iter()
            .any(|conflict| conflict.kind == "replacePath"));
        let root = temp.path().join("objects");
        let locks = super::super::revisions::lock(&root, &entries, &pack).unwrap();
        fs::write(game.join("mod/base/common/example.txt"), "updated").unwrap();
        let frozen = super::super::revisions::entries(&root, &locks).unwrap();
        let frozen_base = frozen.iter().find(|entry| entry.info.id == base).unwrap();
        assert_eq!(
            fs::read_to_string(
                frozen_base
                    .content
                    .as_ref()
                    .unwrap()
                    .join("common/example.txt")
            )
            .unwrap(),
            "original"
        );
        apply_entries(&game, &pack, &frozen).unwrap();
        assert!(fs::read_to_string(game.join("dlc_load.json"))
            .unwrap()
            .contains("msl_locked_"));
        fs::write(
            frozen_base
                .content
                .as_ref()
                .unwrap()
                .join("common/example.txt"),
            "corrupt",
        )
        .unwrap();
        assert!(super::super::revisions::entries(&root, &locks).is_err());
        fs::write(
            game.join("mod/base.mod"),
            "name=\"Base\" dependencies={\"Addon\"} path=\"mod/base\"",
        )
        .unwrap();
        let (entries, _) = collect_entries(&game, &[]).unwrap();
        assert!(
            super::super::analysis::dependencies(&entries, &pack.mod_ids)
                .issues
                .iter()
                .any(|issue| issue.kind == "cycle")
        );
    }

    #[test]
    fn scan_apply_and_restore_preserves_dlc_and_order() {
        let root = tempfile::tempdir().unwrap();
        let game = root.path().join("game");
        let workshop = root.path().join("workshop");
        fs::create_dir_all(game.join("mod/local")).unwrap();
        fs::write(
            game.join("mod/local.mod"),
            "name=\"Local\"\npath=\"mod/local\"",
        )
        .unwrap();
        fs::create_dir_all(workshop.join("123")).unwrap();
        fs::write(
            workshop.join("123/descriptor.mod"),
            "name=\"Workshop\"\nsupported_version=\"1.16.*\"",
        )
        .unwrap();
        let before =
            br#"{"disabled_dlcs":["dlc/a.dlc"],"enabled_mods":["mod/old.mod"],"extra":true}"#;
        fs::write(game.join("dlc_load.json"), before).unwrap();
        let (entries, warnings) = collect_entries(&game, &[workshop]).unwrap();
        assert!(warnings.is_empty());
        let pack = Modpack {
            name: "Pack".into(),
            mod_ids: vec!["steam:123".into(), "local:local.mod".into()],
        };
        let applied = apply_entries(&game, &pack, &entries).unwrap();
        let current: Value =
            serde_json::from_slice(&fs::read(game.join("dlc_load.json")).unwrap()).unwrap();
        assert_eq!(
            current["enabled_mods"],
            json!(["mod/msl_workshop_123.mod", "mod/local.mod"])
        );
        assert_eq!(current["disabled_dlcs"], json!(["dlc/a.dlc"]));
        assert_eq!(current["extra"], true);
        assert_eq!(
            fs::read(game.join("dlc_load.json.msl.bak")).unwrap(),
            before
        );
        applied.restore().unwrap();
        assert_eq!(fs::read(game.join("dlc_load.json")).unwrap(), before);
        let missing = Modpack {
            name: "Missing".into(),
            mod_ids: vec!["steam:456".into()],
        };
        assert!(apply_entries(&game, &missing, &entries)
            .err()
            .unwrap()
            .starts_with("MOD_MISSING:"));
        assert_eq!(fs::read(game.join("dlc_load.json")).unwrap(), before);
    }
}
