//! Mod 管理服务。整合包以游戏为单位保存在启动器数据目录，扫描与启动配置由游戏适配器负责。
//! 调用方持有游戏库锁，串行化整合包读写和启动配置交接。

mod analysis;
mod cgsf;
pub(crate) mod collection_settings;
mod content;
pub(crate) use content::{Progress, Run};
mod cs;
mod descriptor;
mod events;
pub(crate) mod files;
pub(crate) mod game_config;
pub(crate) mod game_options;
pub(crate) use events::{begin, cancel};
mod adapters;
mod dotnet;
mod paradox;
pub(crate) mod paths;
pub(crate) use adapters::{game_kind, Kind, CITIES, PROFILES};
pub(crate) use cs::data_dir as cities_data_dir;
pub(crate) use files::open_directory;
pub(crate) mod collections;
mod import;
pub(crate) mod manifest;
pub mod online;
pub(crate) mod preflight;
pub(crate) mod revisions;
pub(crate) mod update;
pub use preflight::check;
pub(crate) mod tasks;
pub(crate) mod watch;

use std::collections::HashSet;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::bus::event::{Event, MODPACKS_CHANGED};
use crate::domain::config;
use crate::domain::library::{self, Library};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
/// 已扫描模组的元数据，is_available 为 false 时启动会拒绝该引用。
pub struct InstalledMod {
    pub id: String,
    pub name: String,
    pub version: Option<String>,
    /// 仅反映描述文件声明，缺少版本时返回 unknown。
    pub compatibility: &'static str,
    pub supported_version: Option<String>,
    pub source: String,
    pub is_available: bool,
    /// 模组目录内的本机图片，缺失或路径无效时界面回退首字。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon_path: Option<String>,
}

// 描述文件来自第三方。只允许目录内的图片，解析链接后再次核对归属。
fn local_icon(root: &Path, picture: Option<&str>) -> Option<String> {
    if !root.is_absolute() || !root.is_dir() {
        return None;
    }
    let declared = picture.map(|value| value.replace('\\', "/"));
    let icon = declared
        .as_deref()
        .into_iter()
        .chain([
            "thumbnail.png",
            "thumbnail.jpg",
            "thumbnail.jpeg",
            "thumbnail.webp",
            "icon.png",
            "icon.jpg",
            "icon.jpeg",
            "icon.webp",
        ])
        .find_map(|name| {
            if !content::safe_relative(name) {
                return None;
            }
            let path = root.join(name);
            let ext = path.extension()?.to_str()?.to_ascii_lowercase();
            if !matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "webp") {
                return None;
            }
            let metadata = path.metadata().ok()?;
            if !metadata.is_file() || !(1..=4 * 1024 * 1024).contains(&metadata.len()) {
                return None;
            }
            let resolved = path.canonicalize().ok()?;
            if !resolved.starts_with(root.canonicalize().ok()?) {
                return None;
            }
            resolved.to_str().map(str::to_owned)
        });
    icon
}

#[test]
fn icon_prefers_declared_picture_and_rejects_external_paths() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("mod");
    fs::create_dir_all(root.join("art")).unwrap();
    fs::write(temp.path().join("other.png"), b"x").unwrap();
    assert!(local_icon(&root, Some("../other.png")).is_none());
    fs::write(root.join("thumbnail.png"), b"x").unwrap();
    fs::write(root.join("art/cover.jpg"), b"x").unwrap();
    assert!(local_icon(&root, Some("art/cover.jpg"))
        .unwrap()
        .ends_with("cover.jpg"));
    assert!(local_icon(&root, Some("../other.png"))
        .unwrap()
        .ends_with("thumbnail.png"));
}

/// 整合包按启用模组的数组顺序记录加载次序。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Modpack {
    pub name: String,
    pub mod_ids: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
/// 游戏的扫描结果与整合包清单。
pub struct ModState {
    pub game_version: Option<String>,
    /// 当前构建提供 Steam 账号订阅接口。
    pub can_subscribe: bool,
    pub mods: Vec<InstalledMod>,
    pub packs: Vec<Modpack>,
    pub data_directory: String,
    pub warnings: Vec<String>,
    pub locked_packs: Vec<String>,
}

#[derive(serde::Serialize)]
pub(crate) struct Active {
    #[serde(rename = "gameVersion")]
    game_version: Option<String>,
    #[serde(rename = "workshopNames")]
    workshop_names: std::collections::BTreeMap<String, String>,
    #[serde(rename = "canSubscribe")]
    can_subscribe: bool,
    #[serde(rename = "canUnsubscribe")]
    can_unsubscribe: bool,
    revision: String,
    configured: bool,
    entries: Vec<ActiveEntry>,
    packs: Vec<PackChoice>,
    mods: Vec<InstalledMod>,
    warnings: Vec<String>,
    subscriptions: Option<Vec<String>>,
}

#[derive(serde::Serialize)]
struct ActiveEntry {
    reference: String,
    name: Option<String>,
    available: bool,
    id: Option<String>,
}

#[derive(serde::Serialize)]
struct PackChoice {
    name: String,
    #[serde(rename = "coverIds")]
    cover_ids: Vec<String>,
    count: usize,
    locked: bool,
    matches: bool,
}

struct Entry {
    info: InstalledMod,
    reference: String,
    generated: Option<String>,
    content: Option<PathBuf>,
    details: descriptor::Details,
}

struct AppliedConfig {
    profile: Option<Box<AppliedConfig>>,
    path: PathBuf,
    previous: Option<Vec<u8>>,
}

impl AppliedConfig {
    /// 恢复启动前配置；恢复失败向调用方报告，备份仍保留。
    fn restore(self) -> Result<(), String> {
        if let Some(profile) = self.profile {
            profile.restore()?;
        }
        match self.previous {
            Some(bytes) => atomic_write(&self.path, &bytes),
            None => fs::remove_file(&self.path),
        }
        .map_err(|e| format!("MOD_IO: 恢复启动配置失败：{e}"))
    }
}

/// 任务对账等库外场景按应用配置判定适配器；游戏不存在或未适配时返回 None。
pub(crate) fn mod_kind_for(name: &str) -> Result<Option<Kind>, String> {
    let Some(app) = crate::domain::config::load_apps()?
        .into_iter()
        .find(|app| app.name == name)
    else {
        return Ok(None);
    };
    Ok(game_kind(&app.executable_path))
}

/// analyze 在库锁外执行，按持久化应用配置判定适配器。
fn kind_by_game(name: &str) -> Result<Kind, String> {
    let app = crate::domain::config::load_apps()?
        .into_iter()
        .find(|app| app.name == name)
        .ok_or_else(|| format!("APP_NOT_FOUND: {name}"))?;
    game_kind(&app.executable_path).ok_or_else(|| "MOD_UNSUPPORTED: 当前游戏尚未适配".into())
}

pub(crate) fn require_game<'a>(
    lib: &'a Library,
    name: &str,
) -> Result<(&'a library::GameItem, Kind), String> {
    let item = lib
        .items
        .iter()
        .find(|item| item.name == name)
        .ok_or_else(|| format!("APP_NOT_FOUND: {name}"))?;
    let kind = game_kind(&item.executable_path).ok_or("MOD_UNSUPPORTED: 当前游戏尚未适配")?;
    Ok((item, kind))
}

/// 分析指定草稿，调用者先验证游戏；文件分析不持游戏库锁。
/// C:S 无依赖声明，依赖检查由条目的空依赖列表自然通过，冲突扫描照常。
pub fn analyze(
    game: &str,
    documents_dir: &Path,
    pack: &Modpack,
    mut run: Option<Run>,
) -> Result<analysis::Report, String> {
    if !valid_draft(pack) {
        return Err("MOD_INVALID: 整合包名称或模组列表无效".into());
    }
    let kind = kind_by_game(game)?;
    if let Some(scan) = run.as_mut().filter(|r| r.events.is_some()) {
        let profile = kind.profile()?;
        if !profile.deep_analysis {
            return Err("MOD_UNSUPPORTED: 当前游戏未适配深入分析".into());
        }
        if profile == adapters::STELLARIS {
            scan.focuses = None;
        }
        for parser in [&mut scan.events, &mut scan.focuses].into_iter().flatten() {
            parser.use_scripts(profile);
        }
    }
    let records = load_records(&packs_path(kind))?;
    if let Some(locks) = records
        .iter()
        .find(|record| record.pack == *pack)
        .and_then(|record| record.current().locks.as_ref())
    {
        let entries = revisions::entries(&revisions::object_dir(), locks)?;
        if let Some(r) = &mut run {
            r.disable_cache();
        }
        return Ok(analysis::analyze(&entries, &pack.mod_ids, run));
    }
    let (entries, warnings) = match kind {
        Kind::Paradox(p) => paradox::scan(p, &p.data_dir(documents_dir))?,
        Kind::Cities => cs::scan_game(game)?,
    };
    let mut report = analysis::analyze(&entries, &pack.mod_ids, run);
    report.warnings.extend(warnings);
    Ok(report)
}

fn packs_path(kind: Kind) -> PathBuf {
    config::default_directory()
        .join("modpacks")
        .join(format!("{}.json", kind.storage_id()))
}

fn load_records(path: &Path) -> Result<Vec<revisions::Record>, String> {
    match fs::read(path) {
        Ok(bytes) => {
            let mut packs: Vec<revisions::Record> =
                serde_json::from_slice(&bytes).map_err(|e| format!("MOD_IO: [invalid] {e}"))?;
            let mut names = HashSet::new();
            let mut ids = HashSet::new();
            for record in &mut packs {
                record.migrate();
                if path
                    .file_name()
                    .is_some_and(|name| name == "cities_skylines.json")
                {
                    record.pack.mod_ids.retain(|id| !id.starts_with("builtin:"));
                    for revision in &mut record.history {
                        revision
                            .pack
                            .mod_ids
                            .retain(|id| !id.starts_with("builtin:"));
                        if let Some(locks) = &mut revision.locks {
                            locks.retain(|id, _| !id.starts_with("builtin:"));
                        }
                    }
                }
                let pack = &record.pack;
                if !record.valid()
                    || pack.name.trim() != pack.name
                    || !names.insert(pack.name.to_ascii_lowercase())
                    || !ids.insert(record.id.clone())
                {
                    return Err("MOD_IO: 整合包存储包含无效或重复记录".into());
                }
            }
            Ok(packs)
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(super::diagnostics::mod_error("读取模组包", e)),
    }
}

#[cfg(test)]
fn load_packs(path: &Path) -> Result<Vec<Modpack>, String> {
    Ok(load_records(path)?
        .into_iter()
        .map(|record| record.pack)
        .collect())
}

fn valid_pack(pack: &Modpack) -> bool {
    !pack.name.is_empty() && valid_draft(pack)
}

fn valid_draft(pack: &Modpack) -> bool {
    let mut unique = HashSet::new();
    pack.name.chars().count() <= 100
        && !pack.name.chars().any(char::is_control)
        && pack.mod_ids.len() <= 2000
        && pack.mod_ids.iter().all(|id| {
            !id.starts_with("builtin:") && !id.is_empty() && id.len() <= 512 && unique.insert(id)
        })
}

fn persist_records(kind: Kind, packs: &[revisions::Record]) -> Result<Vec<Modpack>, String> {
    if packs.iter().any(|record| !record.valid()) {
        return Err("MOD_INVALID: 整合包修订无效或超限".into());
    }
    let bytes = serde_json::to_vec_pretty(packs).map_err(|e| format!("MOD_IO: {e}"))?;
    let path = packs_path(kind);
    let backup = path.with_extension("v1.bak");
    if path.is_file() && !backup.exists() {
        let old = fs::read(&path).map_err(|e| format!("MOD_IO: {e}"))?;
        atomic_write(&backup, &old).map_err(|e| format!("MOD_IO: {e}"))?;
    }
    atomic_write(&path, &bytes).map_err(|e| super::diagnostics::mod_error("保存模组包", e))?;
    let visible: Vec<_> = packs.iter().map(|record| record.pack.clone()).collect();
    crate::bus::publish(Event::host(MODPACKS_CHANGED, &visible));
    Ok(visible)
}

/// 同目录临时文件落盘后替换目标，失败时保留原文件。
pub(crate) fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let parent = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(parent)?;
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    file.persist(path).map_err(|e| e.error)?;
    Ok(())
}

fn installed(
    lib: &Library,
    game: &str,
    documents_dir: &Path,
) -> Result<(Kind, PathBuf, Vec<Entry>, Vec<String>), String> {
    let (item, kind) = require_game(lib, game)?;
    let (dir, (entries, warnings)) = match kind {
        Kind::Paradox(p) => {
            let dir = p.data_dir(documents_dir);
            let scan = paradox::scan(p, &dir)?;
            (dir, scan)
        }
        Kind::Cities => (cs::data_dir(), cs::scan(Path::new(&item.executable_path))?),
    };
    Ok((kind, dir, entries, warnings))
}

/// 读取本机模组和整合包；扫描告警随结果返回，配置损坏则返回错误。
pub fn state(lib: &Library, game: &str, documents_dir: &Path) -> Result<ModState, String> {
    let (kind, game_dir, mods, warnings) = installed(lib, game, documents_dir)?;
    let records = load_records(&packs_path(kind))?;
    let locked_packs = records
        .iter()
        .filter(|record| record.current().locks.is_some())
        .map(|record| record.pack.name.clone())
        .collect();
    let game_version = library::version_label_for(&require_game(lib, game)?.0.executable_path);
    let mods = mods
        .into_iter()
        .map(|mut entry| {
            entry.info.compatibility = compatibility(
                game_version.as_deref(),
                entry.info.supported_version.as_deref(),
            );
            entry.info
        })
        .collect();
    Ok(ModState {
        game_version,
        can_subscribe: cfg!(all(feature = "accounts", target_os = "windows")),
        mods,
        packs: records.into_iter().map(|record| record.pack).collect(),
        data_directory: game_dir.to_string_lossy().into_owned(),
        warnings,
        locked_packs,
    })
}

/// 保存新建或编辑的整合包；无效名称、重复名称或模组 ID 返回 MOD_INVALID。
pub fn save(
    lib: &Library,
    game: &str,
    mut pack: Modpack,
    original_name: Option<&str>,
) -> Result<Vec<Modpack>, String> {
    let (_, kind) = require_game(lib, game)?;
    pack.name = pack.name.trim().to_string();
    if !valid_pack(&pack) {
        return Err("MOD_INVALID: 整合包名称或模组列表无效".into());
    }
    let mut packs = load_records(&packs_path(kind))?;
    if packs.iter().any(|existing| {
        existing.pack.name.eq_ignore_ascii_case(&pack.name)
            && Some(existing.pack.name.as_str()) != original_name
    }) {
        return Err("MOD_INVALID: 整合包名称已存在".into());
    }
    if let Some(original) = original_name {
        let slot = packs
            .iter_mut()
            .find(|existing| existing.pack.name == original)
            .ok_or("MOD_INVALID: 整合包已不存在")?;
        if slot.pack != pack {
            let locks = slot.current().locks.clone().filter(|locks| {
                locks.len() == pack.mod_ids.len()
                    && pack.mod_ids.iter().all(|id| locks.contains_key(id))
            });
            slot.append(pack, locks);
        }
    } else {
        packs.push(revisions::Record::new(pack));
    }
    persist_records(kind, &packs)
}

/// 删除整合包记录；模组文件仍留在原位置。
pub fn remove(lib: &Library, game: &str, name: &str) -> Result<Vec<Modpack>, String> {
    let (_, kind) = require_game(lib, game)?;
    let mut packs = load_records(&packs_path(kind))?;
    packs.retain(|record| record.pack.name != name);
    persist_records(kind, &packs)
}

/// 获取不可变修订列表；找不到整合包返回 MOD_INVALID。
pub fn history(lib: &Library, game: &str, name: &str) -> Result<Vec<revisions::Revision>, String> {
    let (_, kind) = require_game(lib, game)?;
    Ok(read_record(kind, name)?.history)
}

/// 绑定默认包时按游戏适配器校验名称，未适配游戏拒绝绑定。
pub(crate) fn validate_instance_pack(exe: &str, name: &str) -> Result<(), String> {
    read_record(game_kind(exe).ok_or("MOD_UNSUPPORTED:")?, name).map(|_| ())
}
fn read_record(kind: Kind, name: &str) -> Result<revisions::Record, String> {
    load_records(&packs_path(kind))?
        .into_iter()
        .find(|record| record.pack.name == name)
        .ok_or_else(|| "MOD_INVALID: 整合包已不存在".into())
}

/// 读取锁定操作起点；返回稳定 ID 与修订号供提交时校验。
pub fn lock_start(lib: &Library, game: &str, name: &str) -> Result<(String, u64, Modpack), String> {
    let (_, kind) = require_game(lib, game)?;
    let record = read_record(kind, name)?;
    Ok((record.id.clone(), record.current().number, record.pack))
}

/// 创建独立内容快照；失败时不修改修订。
pub fn lock_content(
    lib: &Library,
    game: &str,
    documents: &Path,
    pack: &Modpack,
) -> Result<revisions::Locks, String> {
    let entries = match require_game(lib, game)?.1 {
        Kind::Paradox(p) => {
            let (entries, _) = paradox::scan(p, &p.data_dir(documents))?;
            entries
        }
        Kind::Cities => {
            let item = require_game(lib, game)?.0;
            cs::scan(Path::new(&item.executable_path))?.0
        }
    };
    let root = revisions::object_dir();
    let record = read_record(require_game(lib, game)?.1, &pack.name)?;
    // 写入快照后缺失项可能已补齐，须在写入前判定是否处于恢复流程。
    if let Some(expected) = &record.current().locks {
        if expected
            .values()
            .any(|hash| !root.join(hash).join("effective.mod").is_file())
        {
            return revisions::restore_missing(&root, &entries, expected);
        }
    }
    revisions::lock(&root, &entries, pack)
}

/// 仅当锁定期间当前修订未变化时提交新锁定修订。
pub fn lock_finish(
    lib: &Library,
    game: &str,
    id: &str,
    number: u64,
    locks: revisions::Locks,
) -> Result<Vec<Modpack>, String> {
    let (_, kind) = require_game(lib, game)?;
    let mut records = load_records(&packs_path(kind))?;
    let record = records
        .iter_mut()
        .find(|record| record.id == id && record.current().number == number)
        .ok_or("MOD_INVALID: 整合包已修改，请重新锁定")?;
    if let Some(expected) = &record.current().locks {
        let unavailable = expected.values().any(|hash| {
            !revisions::object_dir()
                .join(hash)
                .join("effective.mod")
                .is_file()
        });
        if unavailable && expected != &locks {
            return Err("MOD_INVALID: 本机模组内容与导入的锁定版本不匹配".into());
        }
    }
    record.append(record.pack.clone(), Some(locks));
    persist_records(kind, &records)
}

/// 恢复历史修订内容并追加记录；名称冲突时拒绝覆盖其他整合包。
pub fn rollback(
    lib: &Library,
    game: &str,
    name: &str,
    number: u64,
    token: &str,
) -> Result<Vec<Modpack>, String> {
    let (_, kind) = require_game(lib, game)?;
    let mut records = load_records(&packs_path(kind))?;
    let index = records
        .iter()
        .position(|record| record.pack.name == name)
        .ok_or("MOD_INVALID: 整合包已不存在")?;
    let revision = update::verify_rollback(&records[index], number, token)?;
    if records.iter().enumerate().any(|(other, record)| {
        other != index && record.pack.name.eq_ignore_ascii_case(&revision.pack.name)
    }) {
        return Err("MOD_INVALID: 历史名称已被其他整合包使用".into());
    }
    if let Some(locks) = &revision.locks {
        let root = revisions::object_dir();
        // 导入的清单可能只有锁定哈希；已存在的快照必须逐个通过校验。
        for hash in locks.values() {
            if root
                .join(hash)
                .try_exists()
                .map_err(|e| format!("MOD_IO: {e}"))?
            {
                revisions::verified(&root, hash)?;
            }
        }
    }
    records[index].append(revision.pack, revision.locks);
    persist_records(kind, &records)
}

/// 安装用户选中的目录或 ZIP；冲突和非法描述文件返回 MOD_INVALID。
pub fn import_mod(
    lib: &Library,
    game: &str,
    documents_dir: &Path,
    source: &Path,
    local_name: Option<&str>,
    paradox_id: Option<&str>,
) -> Result<String, String> {
    let (_, kind) = require_game(lib, game)?;
    match kind {
        Kind::Paradox(p) => {
            import::install(&p.data_dir(documents_dir), source, local_name, paradox_id)
        }
        Kind::Cities => {
            if paradox_id.is_some() {
                return Err("MOD_INVALID: 当前游戏不支持平台 ID 安装".into());
            }
            cs::import(source, local_name)
        }
    }
}

/// 导入社区清单并保存新整合包；同名时拒绝覆盖。
pub fn import_pack(lib: &Library, game: &str, path: &Path) -> Result<Modpack, String> {
    let (_, kind) = require_game(lib, game)?;
    let (pack, locks) = manifest::read_versioned(path, kind.storage_id())?;
    insert_pack(kind, pack, locks)
}

fn insert_pack(
    kind: Kind,
    pack: Modpack,
    locks: Option<revisions::Locks>,
) -> Result<Modpack, String> {
    if !valid_pack(&pack) {
        return Err("MOD_INVALID: 整合包名称或引用无效".into());
    }
    let mut records = load_records(&packs_path(kind))?;
    if records
        .iter()
        .any(|record| record.pack.name.eq_ignore_ascii_case(&pack.name))
    {
        return Err("MOD_INVALID: 整合包名称已存在".into());
    }
    // 导入即为首个修订，锁定清单没有可供回退的无锁前身。
    let mut record = revisions::Record::new(pack.clone());
    record.history[0].locks = locks;
    records.push(record);
    persist_records(kind, &records)?;
    Ok(pack)
}

/// 导出已保存的社区清单；找不到整合包时返回 MOD_INVALID。
pub fn export_pack(
    lib: &Library,
    game: &str,
    name: &str,
    path: &Path,
    references_only: bool,
    expected_revision: Option<&revisions::Revision>,
) -> Result<(), String> {
    let (_, kind) = require_game(lib, game)?;
    let record = read_record(kind, name)?;
    if expected_revision.is_some_and(|revision| revision != record.current()) {
        return Err("MOD_INVALID: 整合包已变化，请重新导出".into());
    }
    let pack = &record.pack;
    manifest::write_versioned(
        path,
        pack,
        kind.storage_id(),
        if references_only {
            None
        } else {
            record.current().locks.as_ref()
        },
    )
}

/// 读取游戏当前启用顺序；配置损坏时保留原文件并返回错误。
pub fn active(
    lib: &mut Library,
    game: &str,
    documents: &Path,
    known: Option<&str>,
) -> Result<Option<Active>, String> {
    let (_, kind) = require_game(lib, game)?;
    let dir = game_config::directory(lib, kind, documents)?;
    active_from(lib, game, documents, known, &dir)
}

fn active_from(
    lib: &Library,
    game: &str,
    documents: &Path,
    known: Option<&str>,
    dir: &Path,
) -> Result<Option<Active>, String> {
    let (item, kind) = require_game(lib, game)?;
    let exe = &item.executable_path;
    let mut result = match kind {
        Kind::Cities => cs::active(Path::new(exe), dir, known)?,
        Kind::Paradox(p) => paradox::active(p, &p.data_dir(documents), dir, known, || {
            load_records(&packs_path(kind))
        })?,
    };
    if let Some(active) = &mut result {
        active.game_version = library::version_label_for(exe);
        for info in &mut active.mods {
            info.compatibility = compatibility(
                active.game_version.as_deref(),
                info.supported_version.as_deref(),
            );
        }
        match online::workshop_names(kind) {
            Ok(names) => active.workshop_names = names,
            Err(reason) => active.warnings.push(reason),
        }
    }
    Ok(result)
}

fn apply_paradox(
    p: adapters::Profile,
    exe: &Path,
    documents_dir: &Path,
    record: &revisions::Record,
) -> Result<AppliedConfig, String> {
    let pack = &record.pack;
    let game_dir = p.data_dir(documents_dir);
    let settings = record
        .origin
        .as_ref()
        .map(|o| &o.settings)
        .filter(|s| !s.empty());
    if let Some(s) = settings {
        s.validate(exe, Kind::Paradox(p))?;
    }
    if let Some(locks) = &record.current().locks {
        let entries = revisions::entries(&revisions::object_dir(), locks)?;
        analysis::dependencies(&entries, &pack.mod_ids).launch_check()?;
        paradox::apply_profile(&game_dir, pack, &entries, settings)
    } else {
        paradox::apply(p, &game_dir, pack, settings)
    }
}

/// 只允许按位置重排已有引用。集合型游戏没有加载顺序，调用方应隐藏排序操作。
pub fn reorder(
    lib: &Library,
    game: &str,
    documents: &Path,
    known: &[String],
    order: &[usize],
) -> Result<(), String> {
    game_config::ensure_writable(lib)?;
    let (_, kind) = require_game(lib, game)?;
    let Kind::Paradox(profile) = kind else {
        return Err("MOD_UNSUPPORTED: 游戏不支持加载顺序".into());
    };
    paradox::reorder(&profile.data_dir(documents), known, order)
}

/// 单项启停按现有顺序增删，官启已修改时拒绝覆盖。
pub fn toggle(
    lib: &Library,
    game: &str,
    documents: &Path,
    known: &[String],
    enable_id: Option<&str>,
    disable_index: Option<usize>,
) -> Result<(), String> {
    game_config::ensure_writable(lib)?;
    let (item, kind) = require_game(lib, game)?;
    if kind == Kind::Cities {
        return cs::toggle(
            Path::new(&item.executable_path),
            known,
            enable_id,
            disable_index,
        );
    }
    let p = kind.profile()?;
    paradox::toggle(p, &p.data_dir(documents), known, enable_id, disable_index)
}

/// 明确选择整合包后应用；空名称清空启用列表，校验失败时不替换配置。
pub fn apply(lib: &Library, game: &str, documents: &Path, name: &str) -> Result<(), String> {
    game_config::ensure_writable(lib)?;
    let (item, kind) = require_game(lib, game)?;
    if kind == Kind::Cities {
        let ids = if name.is_empty() {
            vec![]
        } else {
            read_record(kind, name)?.pack.mod_ids
        };
        cs::apply_ids(&ids, Path::new(&item.executable_path))?;
        return Ok(());
    }
    crate::domain::launcher::ensure_stopped(Path::new(&item.executable_path))?;
    let p = kind.profile()?;
    if name.is_empty() {
        paradox::apply_entries(
            &p.data_dir(documents),
            &Modpack {
                name: String::new(),
                mod_ids: vec![],
            },
            &[],
        )?;
    } else {
        apply_paradox(
            p,
            Path::new(&item.executable_path),
            documents,
            &read_record(kind, name)?,
        )?;
    }
    Ok(())
}

/// 按已保存的整合包启动；缺失模组阻止加载配置写入，进程创建失败时回滚。
pub fn launch(
    lib: &mut Library,
    game: &str,
    name: &str,
    documents_dir: &Path,
    developer_mode: bool,
    task: Option<u64>,
) -> Result<crate::domain::launcher::LaunchOutcome, String> {
    game_config::ensure_writable(lib)?;
    let (item, kind) = require_game(lib, game)?;
    let executable_path = Path::new(&item.executable_path);
    if !executable_path.is_absolute() || !executable_path.is_file() {
        return Err(format!(
            "EXECUTABLE_NOT_FOUND: {}",
            executable_path.display()
        ));
    }
    let record = read_record(kind, name)?;
    let pack = &record.pack;
    let applied = match kind {
        Kind::Paradox(p) => apply_paradox(p, executable_path, documents_dir, &record)?,
        Kind::Cities => {
            // 启用键只认本机真实目录；锁定快照仅保留修订历史，
            // 应用前以扫描校验引用齐全，进程守卫在 cs::apply_ids 内。
            cs::apply_ids(&pack.mod_ids, Path::new(&item.executable_path))?
        }
    };
    if let Some(id) = task {
        super::launch_tasks::advance(id, super::launch_tasks::Stage::Starting);
    }
    match library::launch(
        lib,
        game,
        developer_mode,
        false,
        record.origin.as_ref().and_then(|o| o.settings.debug),
        task,
    ) {
        Ok(outcome) => Ok(outcome),
        Err(error) => {
            applied.restore()?;
            Err(format!("EXECUTABLE_NOT_FOUND: {error}"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cities_records_drop_builtin_references() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("cities_skylines.json");
        let pack = Modpack {
            name: "city".into(),
            mod_ids: vec!["builtin:UnlimitedMoney".into(), "steam:456".into()],
        };
        fs::write(
            &path,
            serde_json::to_vec(&[revisions::Record::new(pack)]).unwrap(),
        )
        .unwrap();
        let records = load_records(&path).unwrap();
        assert_eq!(records[0].pack.mod_ids, ["steam:456"]);
        assert_eq!(records[0].current().pack, records[0].pack);
    }
    #[test]
    fn stored_modpacks_round_trip_and_io_failure_is_reported() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("modpacks.json");
        assert!(load_packs(&path).unwrap().is_empty());
        let packs = [Modpack {
            name: "测试整合包".into(),
            mod_ids: vec!["steam:123".into(), "local:missing.mod".into()],
        }];
        atomic_write(&path, &serde_json::to_vec(&packs).unwrap()).unwrap();
        let loaded = load_packs(&path).unwrap();
        assert_eq!(loaded[0].name, packs[0].name);
        assert_eq!(loaded[0].mod_ids, packs[0].mod_ids);
        atomic_write(&path, b"invalid json").unwrap();
        assert!(load_packs(&path).unwrap_err().starts_with("MOD_IO:"));
    }
}

fn compatibility(game: Option<&str>, declared: Option<&str>) -> &'static str {
    let parse = |s: &str| {
        s.trim()
            .trim_start_matches(['v', 'V'])
            .split('.')
            .map(str::parse::<u32>)
            .collect::<Result<Vec<_>, _>>()
            .ok()
    };
    let Some(actual) = game.and_then(parse) else {
        return "unknown";
    };
    let Some(pattern) = declared.map(str::trim) else {
        return "unknown";
    };
    let prefix = pattern.strip_suffix(".*");
    let Some(expected) = parse(prefix.unwrap_or(pattern)) else {
        return "unknown";
    };
    if expected == actual || prefix.is_some() && actual.starts_with(&expected) {
        "match"
    } else if expected.starts_with(&actual) || prefix.is_none() && actual.starts_with(&expected) {
        "unknown"
    } else {
        "mismatch"
    }
}

#[test]
fn declared_versions_compare_complete_segments() {
    for (pattern, state) in [
        ("1.1.*", "mismatch"),
        ("1.10.*", "match"),
        ("1.10.2", "match"),
        ("1.10", "unknown"),
        ("1.*.2", "unknown"),
        ("", "unknown"),
    ] {
        assert_eq!(compatibility(Some("v1.10.2"), Some(pattern)), state);
    }
    assert_eq!(compatibility(None, Some("1.*")), "unknown");
}
