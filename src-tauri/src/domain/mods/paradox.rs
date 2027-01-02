//! HOI4、EU4、Stellaris 本地描述文件与 Steam 创意工坊适配。用户显式应用或启动整合包时写入游戏用户目录。

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use md5::Digest;
use serde_json::{json, Value};

use super::{atomic_write, descriptor, InstalledMod, Modpack};
use crate::domain::steam;

use super::{adapters::Profile, AppliedConfig, Entry};
pub(super) const GENERATED_MARKER: &str = "# MeetStar Launcher managed workshop descriptor\n";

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
    let info = info(id.into(), &details.fields, id, source, true, Some(&path));

    Ok(Entry {
        info,
        reference: locked_reference(id, hash),
        generated: Some(format!(
            "{GENERATED_MARKER}{}\npath=\"{absolute}\"\n",
            details.portable_text
        )),
        content: Some(path),
        details,
    })
}

fn locked_reference(id: &str, hash: &str) -> String {
    let unique = format!("{:x}", md5::Md5::digest(id.as_bytes()));
    format!("mod/msl_locked_{unique}_{hash}.mod")
}

pub(super) fn children(path: &Path) -> Result<Vec<PathBuf>, String> {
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

pub(super) fn info(
    id: String,
    fields: &HashMap<String, String>,
    fallback: &str,
    source: &str,
    is_available: bool,
    root: Option<&Path>,
) -> InstalledMod {
    InstalledMod {
        id,
        name: fields
            .get("name")
            .filter(|name| !name.trim().is_empty())
            .cloned()
            .unwrap_or_else(|| fallback.to_string()),
        version: fields.get("version").cloned(),
        compatibility: "unknown",
        supported_version: fields.get("supported_version").cloned(),
        source: source.into(),
        is_available,
        icon_path: root
            .and_then(|root| super::local_icon(root, fields.get("picture").map(String::as_str))),
    }
}

fn workshop_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 20 && value.bytes().all(|byte| byte.is_ascii_digit())
}

fn local_identity(file_name: &str, fields: &HashMap<String, String>) -> (String, &'static str) {
    let remote_id = fields.get("remote_file_id").filter(|id| workshop_id(id));
    let paradox_id = file_name
        .strip_prefix("msl_paradox_")
        .and_then(|name| name.strip_suffix(".mod"))
        .filter(|id| super::manifest::numeric_id(id));
    if let Some(id) = paradox_id {
        (format!("paradox:{id}"), "paradox")
    } else if file_name.starts_with("msl_local_") {
        (format!("local:{file_name}"), "local")
    } else {
        match remote_id {
            Some(id) => (format!("steam:{id}"), "steam"),
            None => (format!("local:{file_name}"), "local"),
        }
    }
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
    let available = fields
        .get("path")
        .is_some_and(|value| game_dir.join(value).is_dir())
        || fields
            .get("archive")
            .is_some_and(|value| game_dir.join(value).is_file());
    let (id, source) = local_identity(file_name, fields);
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
    let mut info = info(id, fields, file_name, source, available, content.as_deref());
    if let Some(root) = content.as_ref().filter(|path| path.is_dir()) {
        if let Ok((_, inner)) = descriptor::read_details(&root.join("descriptor.mod")) {
            if fields.get("picture").is_none() {
                if let Some(picture) = inner.fields.get("picture") {
                    info.icon_path = super::local_icon(root, Some(picture));
                }
            }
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
    let (_, details) = descriptor::read_details(&path.join("descriptor.mod"))?;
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
    if absolute.contains(['"', '\n', '\r']) {
        return Err("创意工坊安装目录无法写入描述文件".into());
    }
    // 工坊内的描述可能仍指向作者的开发目录。只注册当前扫描目录和工坊 ID。
    let text = &details.portable_text;
    Ok(Entry {
        info: info(format!("steam:{id}"), fields, id, "steam", true, Some(path)),
        reference: format!("mod/msl_workshop_{id}.mod"),
        generated: Some(format!(
            "{GENERATED_MARKER}{text}\nremote_file_id=\"{id}\"\npath=\"{absolute}\"\n"
        )),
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
    super::paths::scan_extra(game_dir, &mut entries, &mut warnings)?;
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

pub(super) fn scan(profile: Profile, game_dir: &Path) -> Result<(Vec<Entry>, Vec<String>), String> {
    collect_entries(game_dir, &workshop_dirs(profile))
}

pub(super) fn workshop_dirs(profile: Profile) -> Vec<PathBuf> {
    steam::libraries()
        .into_iter()
        .map(|library| {
            library
                .join("steamapps")
                .join("workshop")
                .join("content")
                .join(profile.steam_app_id.to_string())
        })
        .collect()
}

use super::{Active, ActiveEntry, PackChoice};

fn active_entry(
    game_dir: &Path,
    reference: String,
    version: Option<&str>,
    incompatible: &mut usize,
) -> ActiveEntry {
    let mut row = ActiveEntry {
        reference,
        name: None,
        available: false,
        id: None,
    };
    let normalized = row.reference.replace('\\', "/");
    let Some(file) = normalized.strip_prefix("mod/") else {
        return row;
    };
    if !file.ends_with(".mod") || !super::import::portable_component(file) {
        return row;
    }
    let dir = game_dir.join("mod");
    let path = dir.join(file);
    if !fs::symlink_metadata(&dir).is_ok_and(|m| m.is_dir())
        || !fs::symlink_metadata(&path).is_ok_and(|m| m.is_file())
    {
        return row;
    }
    let Ok((_, fields)) = descriptor::read(&path) else {
        return row;
    };
    if super::compatibility(version, fields.get("supported_version").map(String::as_str))
        == "mismatch"
    {
        *incompatible += 1;
    }
    row.name = fields.get("name").cloned();
    row.available = fields
        .get("path")
        .is_some_and(|p| game_dir.join(p).is_dir())
        || fields
            .get("archive")
            .is_some_and(|p| game_dir.join(p).is_file());
    row.id = Some(
        if let Some(id) = file
            .strip_prefix("msl_workshop_")
            .and_then(|s| s.strip_suffix(".mod"))
            .filter(|s| workshop_id(s))
        {
            format!("steam:{id}")
        } else {
            local_identity(file, &fields).0
        },
    );
    row
}

fn enabled_references(config_dir: &Path) -> Result<(bool, Vec<String>), String> {
    #[derive(serde::Deserialize)]
    struct Config {
        enabled_mods: Vec<String>,
    }
    let bytes = read_optional(&config_dir.join("dlc_load.json"))?;
    let configured = bytes.is_some();
    let refs = match bytes {
        None => vec![],
        Some(bytes) => {
            serde_json::from_slice::<Config>(
                bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(&bytes),
            )
            .map_err(|e| format!("MOD_IO: [invalid] dlc_load.json: {e}"))?
            .enabled_mods
        }
    };
    if refs.len() > 2000 {
        return Err("MOD_IO: 启用模组超过 2000 项".into());
    }
    Ok((configured, refs))
}

/// 启动时只检查已启用的描述文件，不扫描未启用模组和工坊目录。
pub(super) fn unavailable(
    game_dir: &Path,
    version: Option<&str>,
    incompatible: &mut usize,
) -> Result<Vec<String>, String> {
    let (_, refs) = enabled_references(game_dir)?;
    let mut seen = std::collections::HashSet::new();
    Ok(refs
        .into_iter()
        .filter(|r| seen.insert(r.clone()))
        .map(|r| active_entry(game_dir, r, version, incompatible))
        .filter(|row| !row.available)
        .map(|row| row.reference)
        .collect())
}

pub(super) fn active(
    profile: Profile,
    game_dir: &Path,
    config_dir: &Path,
    known: Option<&str>,
    records: impl FnOnce() -> Result<Vec<super::revisions::Record>, String>,
) -> Result<Option<Active>, String> {
    let (configured, refs) = enabled_references(config_dir)?;
    let cache = super::online::cached_subscriptions(profile.steam_app_id);
    let fingerprint =
        serde_json::to_vec(&(configured, &refs, &cache, super::paths::load(game_dir)?))
            .map_err(|e| format!("MOD_IO: {e}"))?;
    let revision = format!("{:x}", sha2::Sha256::digest(fingerprint));
    if known == Some(revision.as_str()) {
        return Ok(None);
    }
    let mut entries: Vec<_> = refs
        .into_iter()
        .map(|r| active_entry(game_dir, r, None, &mut 0))
        .collect();
    let (installed, mut warnings) =
        scan(profile, game_dir).unwrap_or_else(|reason| (vec![], vec![reason]));
    // 快照描述文件的名称以原始 ID 摘要标识同一模组，防止与已安装版本重复展示。
    if entries
        .iter()
        .any(|row| row.reference.contains("msl_locked_"))
    {
        let ids: HashMap<_, _> = installed
            .iter()
            .map(|e| {
                (
                    format!("{:x}", md5::Md5::digest(e.info.id.as_bytes())),
                    &e.info.id,
                )
            })
            .collect();
        for row in &mut entries {
            let normalized = row.reference.replace('\\', "/");
            if let Some((key, _)) = normalized
                .strip_prefix("mod/msl_locked_")
                .and_then(|suffix| suffix.split_once('_'))
            {
                row.id = ids.get(key).map(|id| (*id).clone());
            }
        }
    }
    let subscriptions = cache.unwrap_or_else(|reason| {
        warnings.push(reason);
        None
    });
    let packs = records()?
        .into_iter()
        .map(|r| {
            let locks = r.current().locks.as_ref();
            let count = r.pack.mod_ids.len();
            let matches = configured
                && count == entries.len()
                && r.pack.mod_ids.iter().zip(&entries).all(|(id, row)| {
                    if let Some(hash) = locks.and_then(|l| l.get(id)) {
                        row.reference.replace('\\', "/") == locked_reference(id, hash)
                    } else {
                        !row.reference.contains("msl_locked_") && row.id.as_ref() == Some(id)
                    }
                });
            PackChoice {
                name: r.pack.name.clone(),
                cover_ids: r.pack.mod_ids.iter().take(4).cloned().collect(),
                count,
                locked: locks.is_some(),
                matches,
            }
        })
        .collect();
    Ok(Some(Active {
        game_version: None,
        workshop_names: Default::default(),
        can_subscribe: cfg!(all(feature = "accounts", target_os = "windows")),
        can_unsubscribe: cfg!(all(feature = "accounts", target_os = "windows")),
        revision,
        configured,
        mods: installed.into_iter().map(|e| e.info).collect(),
        warnings,
        subscriptions,
        entries,
        packs,
    }))
}

pub(super) fn read_optional(path: &Path) -> Result<Option<Vec<u8>>, String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if !metadata.file_type().is_file() => {
            return Err(format!("MOD_IO: 配置路径不是普通文件：{}", path.display()))
        }
        Ok(metadata) if metadata.len() > 2 * 1024 * 1024 => {
            return Err(format!("MOD_IO: 配置文件过大：{}", path.display()))
        }
        Ok(_) => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(crate::domain::diagnostics::mod_error("读取模组配置", e)),
    }
    fs::read(path)
        .map(Some)
        .map_err(|e| crate::domain::diagnostics::mod_error("读取模组配置", e))
}

pub(super) fn apply_entries(
    game_dir: &Path,
    pack: &Modpack,
    entries: &[Entry],
) -> Result<AppliedConfig, String> {
    apply_profile(game_dir, pack, entries, None)
}
pub(super) fn apply_profile(
    game_dir: &Path,
    pack: &Modpack,
    entries: &[Entry],
    settings: Option<&super::collection_settings::Settings>,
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
    let refs = selected
        .iter()
        .map(|e| e.reference.clone())
        .collect::<Vec<_>>();
    write_profile(game_dir, &refs, &selected, None, settings)
}

pub(super) fn reorder(game_dir: &Path, known: &[String], order: &[usize]) -> Result<(), String> {
    if !(2..=2000).contains(&known.len()) || order.len() != known.len() {
        return Err("MOD_INVALID: 加载顺序长度无效".into());
    }
    let mut seen = vec![false; known.len()];
    for &index in order {
        if index >= known.len() || seen[index] {
            return Err("MOD_INVALID: 加载顺序索引无效".into());
        }
        seen[index] = true;
    }
    let refs: Vec<_> = order.iter().map(|&index| known[index].clone()).collect();
    write_selection(game_dir, &refs, &[], Some(known))?;
    Ok(())
}

pub(super) fn toggle(
    profile: Profile,
    game_dir: &Path,
    known: &[String],
    enable_id: Option<&str>,
    disable_index: Option<usize>,
) -> Result<(), String> {
    let mut refs = known.to_vec();
    match (enable_id, disable_index) {
        (None, Some(index)) if index < refs.len() => {
            refs.remove(index);
            write_selection(game_dir, &refs, &[], Some(known))?;
        }
        (Some(id), None) if refs.len() < 2000 => {
            let (entries, _) = scan(profile, game_dir)?;
            let entry = entries
                .iter()
                .find(|e| e.info.id == id && e.info.is_available)
                .ok_or_else(|| format!("MOD_MISSING: {id}"))?;
            if refs.contains(&entry.reference) {
                return Err("MOD_INVALID: 模组已启用".into());
            }
            refs.push(entry.reference.clone());
            write_selection(game_dir, &refs, &[entry], Some(known))?;
        }
        _ => return Err("MOD_INVALID: 无效的模组开关操作".into()),
    }
    Ok(())
}

pub(super) fn write_selection(
    game_dir: &Path,
    refs: &[String],
    selected: &[&Entry],
    expected: Option<&[String]>,
) -> Result<AppliedConfig, String> {
    write_profile(game_dir, refs, selected, expected, None)
}
fn write_profile(
    game_dir: &Path,
    refs: &[String],
    selected: &[&Entry],
    expected: Option<&[String]>,
    settings: Option<&super::collection_settings::Settings>,
) -> Result<AppliedConfig, String> {
    let path = game_dir.join("dlc_load.json");
    let previous = read_optional(&path)?;
    let mut config: Value = match &previous {
        Some(bytes) => {
            serde_json::from_slice(bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(bytes))
                .map_err(|e| format!("MOD_IO: [invalid] dlc_load.json: {e}"))?
        }
        None => json!({"disabled_dlcs": [], "enabled_mods": []}),
    };
    let object = config
        .as_object_mut()
        .ok_or("MOD_IO: [invalid] dlc_load.json 必须为对象")?;
    // 所有引用验证完成后才生成描述文件，且只覆盖带宿主标记的文件。
    let mut descriptors = Vec::new();
    if let Some(expected) = expected {
        if object.get("enabled_mods") != Some(&json!(expected)) {
            return Err("MOD_INVALID: 游戏配置已变化，请刷新后重试".into());
        }
    }
    for entry in selected {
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
        atomic_write(&target, content.as_bytes())
            .map_err(|e| crate::domain::diagnostics::mod_error("写入模组清单", e))?;
    }
    object.insert("enabled_mods".into(), json!(refs));
    if let Some(bytes) = &previous {
        atomic_write(&game_dir.join("dlc_load.json.msl.bak"), bytes)
            .map_err(|e| format!("MOD_IO: {e}"))?;
    }
    let profile = super::collection_settings::switch(game_dir, object, refs, settings)?;
    let result = (|| {
        let bytes = serde_json::to_vec_pretty(&config).map_err(|e| format!("MOD_IO: {e}"))?;
        if bytes.len() > 2 * 1024 * 1024 {
            return Err("MOD_INVALID: 配置文件过大".to_string());
        }
        // 官启不持有本进程的游戏库锁，避免覆盖准备描述文件期间的外部修改。
        if read_optional(&path)? != previous {
            return Err("MOD_IO: 游戏配置已变化，请刷新后再试".into());
        }
        atomic_write(&path, &bytes)
            .map_err(|e| crate::domain::diagnostics::mod_error("写入模组配置", e))
    })();
    if let Err(error) = result {
        if let Some(rollback) = profile {
            rollback.restore()?
        }
        return Err(error);
    }
    Ok(AppliedConfig {
        path,
        previous,
        profile,
    })
}

pub(super) fn apply(
    profile: Profile,
    game_dir: &Path,
    pack: &Modpack,
    settings: Option<&super::collection_settings::Settings>,
) -> Result<AppliedConfig, String> {
    let (entries, _) = scan(profile, game_dir)?;
    super::analysis::dependencies(&entries, &pack.mod_ids).launch_check()?;
    apply_profile(game_dir, pack, &entries, settings)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "通过 MSL_TEST_WORKSHOP 指定实际工坊条目，仅检查生成内容"]
    fn installed_workshop_registration() {
        let path = PathBuf::from(std::env::var_os("MSL_TEST_WORKSHOP").unwrap());
        let entry = workshop_entry(&path).unwrap();
        if path.join("thumbnail.png").is_file() {
            let icon = entry.info.icon_path.as_deref().unwrap();
            assert!(crate::domain::avatar::try_load_image(Some(icon)).is_some());
        }
        let registration = entry.generated.unwrap();
        let fields = descriptor::parse_details_fields(&registration);
        assert_eq!(
            fs::canonicalize(&fields["path"]).unwrap(),
            fs::canonicalize(path).unwrap()
        );
        assert!(!fields.contains_key("archive"));
        assert_eq!(entry.info.id, format!("steam:{}", fields["remote_file_id"]));
        assert_eq!(entry.info.name, fields["name"]);
    }

    #[test]
    fn launch_check_reads_only_enabled_references_and_preserves_broken_config() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let config = dir.join("dlc_load.json");
        assert!(unavailable(dir, None, &mut 0).unwrap().is_empty());
        fs::create_dir_all(dir.join("mod/local")).unwrap();
        fs::write(dir.join("mod/ok.mod"), r#"name="Local" path="mod/local""#).unwrap();
        fs::write(
            &config,
            br#"{"enabled_mods":["mod/ok.mod","mod/bad.mod","mod/bad.mod"]}"#,
        )
        .unwrap();
        assert_eq!(unavailable(dir, None, &mut 0).unwrap(), ["mod/bad.mod"]);
        fs::write(&config, b"broken").unwrap();
        assert!(unavailable(dir, None, &mut 0).is_err());
        assert_eq!(fs::read(config).unwrap(), b"broken");
    }

    #[test]
    fn stellaris_selection_is_isolated() {
        use super::super::adapters::{EU4, HOI4, STELLARIS};
        let temp = tempfile::tempdir().unwrap();
        let dir = STELLARIS.data_dir(temp.path());
        fs::create_dir_all(dir.join("mod/local")).unwrap();
        fs::write(dir.join("mod/test.mod"), r#"name="Space" path="mod/local""#).unwrap();
        let pack = Modpack {
            name: "Space".into(),
            mod_ids: vec!["local:test.mod".into()],
        };
        let saved = apply(STELLARIS, &dir, &pack, None).unwrap();
        let current = active(STELLARIS, &dir, &dir, None, || Ok(vec![]))
            .unwrap()
            .unwrap();
        assert_eq!(current.entries[0].name.as_deref(), Some("Space"));
        assert!(!HOI4.data_dir(temp.path()).exists() && !EU4.data_dir(temp.path()).exists());
        saved.restore().unwrap();
    }

    #[test]
    fn eu4_selection_preserves_other_settings_and_game() {
        use super::super::adapters::{EU4, HOI4};
        let temp = tempfile::tempdir().unwrap();
        let game = EU4.data_dir(temp.path());
        let other = HOI4.data_dir(temp.path());
        fs::create_dir_all(game.join("mod/local")).unwrap();
        fs::write(
            game.join("mod/test.mod"),
            r#"name="Example" path="mod/local" unknown={ x=1 }"#,
        )
        .unwrap();
        let file = game.join("dlc_load.json");
        let initial = r#"{"enabled_mods":[],"disabled_dlcs":["keep"],"unknown":7}"#;
        fs::write(&file, initial).unwrap();
        let pack = Modpack {
            name: "test".into(),
            mod_ids: vec!["local:test.mod".into()],
        };
        let saved = apply(EU4, &game, &pack, None).unwrap();
        let selected = active(EU4, &game, &game, None, || Ok(vec![]))
            .unwrap()
            .unwrap();
        assert_eq!(selected.entries[0].reference, "mod/test.mod");
        toggle(EU4, &game, &["mod/test.mod".into()], None, Some(0)).unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&fs::read(&file).unwrap()).unwrap(),
            serde_json::from_str::<Value>(initial).unwrap()
        );
        saved.restore().unwrap();
        assert_eq!(fs::read_to_string(file).unwrap(), initial);
        assert!(!other.exists());
    }

    #[test]
    fn reorder_preserves_unknown_and_duplicate_refs_and_rejects_stale_indices() {
        let temp = tempfile::tempdir().unwrap();
        let game = temp.path();
        let path = game.join("dlc_load.json");
        let known = ["missing", "other", "missing"].map(String::from);
        let mut config = json!({"enabled_mods": known, "disabled_dlcs": ["keep"], "extra": 1});
        fs::write(&path, config.to_string()).unwrap();
        for order in [vec![0, 1], vec![0, 0, 2], vec![0, 1, 3]] {
            assert!(reorder(game, &known, &order)
                .unwrap_err()
                .starts_with("MOD_INVALID"));
        }
        reorder(game, &known, &[1, 2, 0]).unwrap();
        assert!(reorder(game, &known, &[2, 0, 1])
            .unwrap_err()
            .starts_with("MOD_INVALID"));
        config["enabled_mods"] = json!(["other", "missing", "missing"]);
        assert_eq!(
            serde_json::from_slice::<Value>(&fs::read(path).unwrap()).unwrap(),
            config
        );
    }

    #[test]
    fn active_tracks_external_edits_and_preserves_unrecognized_references() {
        let temp = tempfile::tempdir().unwrap();
        let game = temp.path();
        let config = game.join("dlc_load.json");
        let read = || {
            active(super::super::adapters::HOI4, game, game, None, || {
                Ok(vec![])
            })
            .unwrap()
            .unwrap()
        };
        assert!(!read().configured);
        fs::create_dir_all(game.join("mod/local")).unwrap();
        fs::write(
            game.join("mod/test.mod"),
            r#"name="Example" path="mod/local" extra={ any="thing" }"#,
        )
        .unwrap();
        let pack = Modpack {
            name: "demo".into(),
            mod_ids: vec!["local:test.mod".into()],
        };
        let records = || Ok(vec![super::super::revisions::Record::new(pack.clone())]);
        fs::write(
            &config,
            r#"{"enabled_mods":["mod/test.mod"],"disabled_dlcs":["keep"],"other":7}"#,
        )
        .unwrap();
        let current = active(super::super::adapters::HOI4, game, game, None, records)
            .unwrap()
            .unwrap();
        assert!(current.packs[0].matches);
        assert_eq!(current.entries[0].name.as_deref(), Some("Example"));
        assert!(current.entries[0].available);
        let known = vec!["mod/test.mod".to_owned()];
        assert!(active(
            super::super::adapters::HOI4,
            game,
            game,
            Some(&current.revision),
            || panic!()
        )
        .unwrap()
        .is_none());
        fs::write(&config,r#"{"enabled_mods":["mod/../test.mod","mod/missing.mod"],"disabled_dlcs":["keep"],"other":7}"#).unwrap();
        let changed = active(
            super::super::adapters::HOI4,
            game,
            game,
            Some(&current.revision),
            records,
        )
        .unwrap()
        .unwrap();
        assert_eq!(changed.entries.len(), 2);
        assert!(changed.entries.iter().all(|r| !r.available));
        assert!(!changed.packs[0].matches);
        assert!(toggle(super::super::adapters::HOI4, game, &known, None, Some(0)).is_err());
        let before = changed
            .entries
            .iter()
            .map(|e| e.reference.clone())
            .collect::<Vec<_>>();
        toggle(
            super::super::adapters::HOI4,
            game,
            &before,
            Some("local:test.mod"),
            None,
        )
        .unwrap();
        let after = read()
            .entries
            .into_iter()
            .map(|e| e.reference)
            .collect::<Vec<_>>();
        assert_eq!(
            after,
            ["mod/../test.mod", "mod/missing.mod", "mod/test.mod"]
        );
        toggle(super::super::adapters::HOI4, game, &after, None, Some(1)).unwrap();
        assert_eq!(read().entries[1].reference, "mod/test.mod");
        apply_entries(
            game,
            &Modpack {
                name: String::new(),
                mod_ids: vec![],
            },
            &[],
        )
        .unwrap();
        assert!(read().entries.is_empty());
        let value: Value = serde_json::from_slice(&fs::read(&config).unwrap()).unwrap();
        assert_eq!(value["disabled_dlcs"], json!(["keep"]));
        assert_eq!(value["other"], 7);
        fs::write(&config, "{").unwrap();
        assert!(active(super::super::adapters::HOI4, game, game, None, records).is_err());
        assert!(apply_entries(game, &pack, &[]).is_err());
        assert_eq!(fs::read(&config).unwrap(), b"{");
    }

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
        let report = super::super::analysis::dependencies(&entries, std::slice::from_ref(&addon));
        assert!(report.issues.iter().any(|issue| issue.kind == "notEnabled"));
        assert_eq!(
            report.suggested_order.unwrap(),
            [base.clone(), addon.clone()]
        );
        let pack = Modpack {
            name: "Test".into(),
            mod_ids: vec![base.clone(), addon.clone()],
        };
        let report = super::super::analysis::analyze(&entries, &pack.mod_ids, None);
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
            r#"name="Workshop" supported_version="1.16.*" path="E:/old" archive="old.zip" remote_file_id="456" extra={ flag=yes }"#,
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
        let registration = game.join("mod/msl_workshop_123.mod");
        let (text, fields) = descriptor::read(&registration).unwrap();
        assert!(!text.contains("E:/old") && !fields.contains_key("archive"));
        assert_eq!(fields["remote_file_id"], "123");
        assert_eq!(
            fs::canonicalize(&fields["path"]).unwrap(),
            fs::canonicalize(root.path().join("workshop/123")).unwrap()
        );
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
