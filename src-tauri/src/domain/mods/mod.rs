//! Mod 管理服务。整合包以游戏为单位保存在启动器数据目录，扫描与启动配置由游戏适配器负责。
//! 调用方持有游戏库锁，串行化整合包读写和启动配置交接。

mod analysis;
mod cgsf;
mod content;
pub(crate) use content::{Progress, Run};
mod cs;
mod descriptor;
mod events;
pub(crate) use events::{begin, cancel};
mod dotnet;
mod hoi4;
mod import;
mod manifest;
pub mod online;
pub(crate) mod preflight;
pub(crate) mod revisions;
pub(crate) mod update;
pub use preflight::check;
pub(crate) mod tasks;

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
    pub supported_version: Option<String>,
    pub source: String,
    pub is_available: bool,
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
    pub mods: Vec<InstalledMod>,
    pub packs: Vec<Modpack>,
    pub data_directory: String,
    pub warnings: Vec<String>,
    pub locked_packs: Vec<String>,
}

/// 已适配的游戏种类；适配器按种类分派扫描与应用。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Hoi4,
    Cities,
}

impl Kind {
    /// 整合包存储与社区清单的稳定标识。
    pub(crate) fn storage_id(self) -> &'static str {
        match self {
            Kind::Hoi4 => "hoi4",
            Kind::Cities => "cities_skylines",
        }
    }
}

/// 按可执行文件名识别游戏种类；未适配种类返回 None。
pub(crate) fn game_kind(executable_path: &str) -> Option<Kind> {
    if cs::is_cities(executable_path) {
        return Some(Kind::Cities);
    }
    let stem = Path::new(executable_path)
        .file_stem()
        .and_then(|stem| stem.to_str());
    if stem.is_some_and(|stem| stem.eq_ignore_ascii_case("hoi4")) {
        return Some(Kind::Hoi4);
    }
    None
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
    if run.as_ref().is_some_and(|r| r.events.is_some()) && kind != Kind::Hoi4 {
        return Err("MOD_UNSUPPORTED: 仅支持 HOI4 事件分析".into());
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
        Kind::Hoi4 => hoi4::scan(&hoi4::data_dir(documents_dir))?,
        // 内置根不可从库外定位且 builtin 条目不可被引用，分析时省略。
        Kind::Cities => cs::scan_user_only()?,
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
                serde_json::from_slice(&bytes).map_err(|e| format!("MOD_IO: {e}"))?;
            let mut names = HashSet::new();
            let mut ids = HashSet::new();
            for record in &mut packs {
                record.migrate();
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
        Err(e) => Err(format!("MOD_IO: {e}")),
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
        && pack
            .mod_ids
            .iter()
            .all(|id| !id.is_empty() && id.len() <= 512 && unique.insert(id))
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
    atomic_write(&path, &bytes).map_err(|e| format!("MOD_IO: {e}"))?;
    let visible: Vec<_> = packs.iter().map(|record| record.pack.clone()).collect();
    crate::bus::publish(Event::host(MODPACKS_CHANGED, &visible));
    Ok(visible)
}

/// 同目录临时文件落盘后替换目标，失败时保留原文件。
pub(super) fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let parent = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(parent)?;
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    file.persist(path).map_err(|e| e.error)?;
    Ok(())
}

/// 读取本机模组和整合包；扫描告警随结果返回，配置损坏则返回错误。
pub fn state(lib: &Library, game: &str, documents_dir: &Path) -> Result<ModState, String> {
    let (_, kind) = require_game(lib, game)?;
    let (game_dir, mods, warnings) = match kind {
        Kind::Hoi4 => {
            let dir = hoi4::data_dir(documents_dir);
            let (mods, warnings) = hoi4::scan(&dir)?;
            (dir, mods, warnings)
        }
        Kind::Cities => {
            let dir = cs::data_dir();
            let item = lib
                .items
                .iter()
                .find(|item| item.name == game)
                .ok_or("APP_NOT_FOUND")?;
            let (mods, warnings) = cs::scan(Path::new(&item.executable_path))?;
            (dir, mods, warnings)
        }
    };
    let records = load_records(&packs_path(kind))?;
    let locked_packs = records
        .iter()
        .filter(|record| record.current().locks.is_some())
        .map(|record| record.pack.name.clone())
        .collect();
    Ok(ModState {
        mods: mods.into_iter().map(|entry| entry.info).collect(),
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
        Kind::Hoi4 => {
            let (entries, _) = hoi4::scan(&hoi4::data_dir(documents))?;
            entries
        }
        Kind::Cities => {
            // C:S 快照从扫描条目复制；内置模组不可被整合包引用。
            let item = require_game(lib, game)?.0;
            let game_dir = Path::new(&item.executable_path)
                .parent()
                .ok_or("MOD_INVALID: 游戏目录无效")?
                .to_path_buf();
            let (entries, _) = cs::scan(&game_dir)?;
            entries
                .into_iter()
                .filter(|entry| entry.info.source != "builtin")
                .collect()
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
) -> Result<Vec<Modpack>, String> {
    let (_, kind) = require_game(lib, game)?;
    let mut records = load_records(&packs_path(kind))?;
    let index = records
        .iter()
        .position(|record| record.pack.name == name)
        .ok_or("MOD_INVALID: 整合包已不存在")?;
    let revision = records[index]
        .history
        .iter()
        .find(|revision| revision.number == number)
        .cloned()
        .ok_or("MOD_INVALID: 修订已不存在")?;
    if records.iter().enumerate().any(|(other, record)| {
        other != index && record.pack.name.eq_ignore_ascii_case(&revision.pack.name)
    }) {
        return Err("MOD_INVALID: 历史名称已被其他整合包使用".into());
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
        Kind::Hoi4 => import::install(
            &hoi4::data_dir(documents_dir),
            source,
            local_name,
            paradox_id,
        ),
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
    let mut record = revisions::Record::new(pack.clone());
    if let Some(locks) = locks {
        record.append(pack.clone(), Some(locks));
    }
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
    lib: &Library,
    game: &str,
    documents: &Path,
    known: Option<&str>,
) -> Result<impl Serialize, String> {
    let (_, kind) = require_game(lib, game)?;
    if kind != Kind::Hoi4 {
        return Err("MOD_UNSUPPORTED: 当前游戏不支持读取启用列表".into());
    }
    hoi4::active(&hoi4::data_dir(documents), known, || {
        load_records(&packs_path(kind))
    })
}

fn apply_hoi4(
    documents_dir: &Path,
    record: &revisions::Record,
) -> Result<hoi4::AppliedConfig, String> {
    let pack = &record.pack;
    let game_dir = hoi4::data_dir(documents_dir);
    if let Some(locks) = &record.current().locks {
        let entries = revisions::entries(&revisions::object_dir(), locks)?;
        analysis::dependencies(&entries, &pack.mod_ids).launch_check()?;
        hoi4::apply_entries(&game_dir, pack, &entries)
    } else {
        hoi4::apply(&game_dir, pack)
    }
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
    if require_game(lib, game)?.1 != Kind::Hoi4 {
        return Err("MOD_UNSUPPORTED: 游戏未适配".into());
    }
    hoi4::toggle(&hoi4::data_dir(documents), known, enable_id, disable_index)
}

/// 明确选择整合包后应用；空名称清空启用列表，校验失败时不替换配置。
pub fn apply(lib: &Library, game: &str, documents: &Path, name: &str) -> Result<(), String> {
    let (_, kind) = require_game(lib, game)?;
    if kind != Kind::Hoi4 {
        return Err("MOD_UNSUPPORTED: 当前游戏不支持切换整合包".into());
    }
    if name.is_empty() {
        hoi4::apply_entries(
            &hoi4::data_dir(documents),
            &Modpack {
                name: String::new(),
                mod_ids: vec![],
            },
            &[],
        )?;
    } else {
        apply_hoi4(documents, &read_record(kind, name)?)?;
    }
    Ok(())
}

/// 按已保存的整合包启动；缺失模组阻止加载配置写入，进程创建失败时回滚。
pub fn launch(
    lib: &mut Library,
    game: &str,
    name: &str,
    documents_dir: &Path,
) -> Result<crate::domain::launcher::LaunchOutcome, String> {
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
        Kind::Hoi4 => apply_hoi4(documents_dir, &record)?,
        Kind::Cities => {
            // 启用键只认本机真实目录；锁定快照仅保留修订历史，
            // 应用前以扫描校验引用齐全，进程守卫在 cs::apply_ids 内。
            cs::apply_ids(&pack.mod_ids, Path::new(&item.executable_path))?
        }
    };
    match library::launch(lib, game) {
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
