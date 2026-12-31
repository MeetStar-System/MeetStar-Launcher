//! Cities: Skylines（C:S 1）模组适配器。扫描根与启用键语义经
//! ColossalManaged.dll 的 PluginManager IL 逆向定案：模组目录为内置
//! `<game>/Files/Mods`、用户 `%LOCALAPPDATA%\Colossal Order\Cities_Skylines\Addons\Mods`
//! 与创意工坊 `steamapps/workshop/content/255710`；游戏跳过 `_` 前缀目录，
//! 启用状态写 `userGameState.cgs` 的 Bool 字典，键 = 目录名（取最后一段并
//! 去扩展名，与 .NET GetFileNameWithoutExtension 一致）+ 目录全串的 mono
//! 哈希 + `.enabled`。游戏运行中会覆写设置文件，写键前必须检查进程。

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use super::cgsf;
use super::dotnet;
use super::import;
use super::{atomic_write, descriptor, InstalledMod};
use super::{AppliedConfig, Entry};

const USER_DIR_COMPANY: &str = "Colossal Order";
const USER_DIR_PRODUCT: &str = "Cities_Skylines";
const EXECUTABLE_STEM: &str = "cities";
/// 内置目录名占位：C:S 内置模组始终存在，展示但不可由整合包引用。
const BUILTIN_PREFIX: &str = "builtin:";

// ---------- 目录与扫描 ----------

/// 游戏用户目录：`%LOCALAPPDATA%\Colossal Order\Cities_Skylines`（macOS 为
/// `~/Library/Application Support/Colossal Order/Cities_Skylines`，与本机实测
/// 的 Unity 持久化路径一致）。
pub(super) fn data_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let base = std::env::var("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|_| {
                std::env::var_os("USERPROFILE")
                    .map(|home| Path::new(&home).join("AppData").join("Local"))
                    .unwrap_or_default()
            });
        base.join(USER_DIR_COMPANY).join(USER_DIR_PRODUCT)
    }
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_default();
        home.join("Library")
            .join("Application Support")
            .join(USER_DIR_COMPANY)
            .join(USER_DIR_PRODUCT)
    }
}

/// 可执行文件是否属于 C:S 1（`Cities.exe`）。
pub(super) fn is_cities(executable_path: &str) -> bool {
    Path::new(executable_path).file_name().is_some_and(|stem| {
        stem.eq_ignore_ascii_case(EXECUTABLE_STEM) || stem.eq_ignore_ascii_case("cities.exe")
    })
}

/// .NET `Path.GetFileNameWithoutExtension` 对最后一段目录名的语义：
/// 去掉最后一个扩展名，但首字符为 `.` 时视作隐藏名不剥离。
fn directory_stem(path: &Path) -> String {
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    match name.rfind('.') {
        // ".hidden" 的前导点不属于扩展名；"a.b.c" 只剥离 ".c"。
        Some(index) if index > 0 => name[..index].to_string(),
        _ => name.to_string(),
    }
}

fn is_underscored(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.starts_with('_'))
}

fn workshop_dirs() -> Vec<PathBuf> {
    crate::domain::steam::libraries()
        .into_iter()
        .map(|library| {
            library
                .join("steamapps")
                .join("workshop")
                .join("content")
                .join(super::Kind::Cities.app_id().to_string())
        })
        .collect()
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

/// 所有入口传入游戏可执行文件，内置插件相对程序所在目录定位。
pub(super) fn scan(executable: &Path) -> Result<(Vec<Entry>, Vec<String>), String> {
    let game_dir = executable
        .parent()
        .filter(|dir| dir.is_absolute())
        .ok_or("MOD_INVALID: 游戏目录无效")?;
    let user_root = data_dir().join("Addons").join("Mods");
    let game_roots = builtin_roots(game_dir);
    let workshop_roots = workshop_dirs();
    let mut entries = Vec::new();
    let mut warnings = Vec::new();
    for path in children(&user_root)? {
        if path.is_dir() && !is_underscored(&path) {
            push_entry(&mut entries, &mut warnings, path, "local");
        }
    }
    for root in &game_roots {
        for path in children(root)? {
            if path.is_dir() && !is_underscored(&path) {
                push_entry(&mut entries, &mut warnings, path, "builtin");
            }
        }
    }
    for root in &workshop_roots {
        for path in children(root)? {
            if path.is_dir()
                && path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(super::manifest::numeric_id)
            {
                push_entry(&mut entries, &mut warnings, path, "steam");
            }
        }
    }
    entries.sort_by(|left, right| {
        left.info
            .name
            .to_lowercase()
            .cmp(&right.info.name.to_lowercase())
            .then(left.info.id.cmp(&right.info.id))
    });
    Ok((entries, warnings))
}

/// 后台分析与下载对账不持有游戏库锁，从已保存的游戏定位内置插件。
pub(super) fn scan_game(game: &str) -> Result<(Vec<Entry>, Vec<String>), String> {
    let app = crate::domain::config::load_apps()?
        .into_iter()
        .find(|a| a.name == game && is_cities(&a.executable_path))
        .ok_or("APP_NOT_FOUND: 游戏已移除")?;
    scan(Path::new(&app.executable_path))
}

/// 内置模组根：游戏目录的 `Files/Mods`。游戏 IL 走 `<gameContentPath>/Mods`，
/// 其中 gameContentPath = 游戏目录/Files。
fn builtin_roots(game_dir: &Path) -> Vec<PathBuf> {
    vec![game_dir.join("Files").join("Mods")]
}

fn push_entry(entries: &mut Vec<Entry>, warnings: &mut Vec<String>, path: PathBuf, source: &str) {
    match mod_entry(path, source) {
        Ok(Some(entry)) => entries.push(entry),
        Ok(None) => {}
        Err(e) => warnings.push(e),
    }
}

/// 单个模组目录转条目：根层与版本目录（`<min>` / `<min>-<max>`）顶层收 DLL，
/// 任一 DLL 解析出 IUserMod 即采用其显示名；与游戏 FindAssemblies 一致只取
/// 顶层非递归。全无 IUserMod DLL 的目录与游戏侧一样不生成条目。
fn mod_entry(path: PathBuf, source: &str) -> Result<Option<Entry>, String> {
    let id = match source {
        "builtin" => format!("{BUILTIN_PREFIX}{}", directory_stem(&path)),
        "steam" => format!(
            "steam:{}",
            path.file_name()
                .and_then(|name| name.to_str())
                .unwrap_or_default()
        ),
        _ => format!(
            "local:{}",
            path.file_name()
                .and_then(|name| name.to_str())
                .unwrap_or_default()
        ),
    };
    let stem = directory_stem(&path);
    let mut dll_paths = Vec::new();
    for candidate in children(&path)? {
        if candidate
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("dll"))
        {
            dll_paths.push(candidate);
        }
    }
    // 版本目录：目录名整体为数字，或 `<min>-<max>` 两段数字；命中任一即把
    // 其顶层 DLL 并入候选（游戏取首个匹配版本，扫描聚合全部命名供展示）。
    for candidate in children(&path)? {
        if !candidate.is_dir() || !is_versioned_dir(&candidate) {
            continue;
        }
        for file in children(&candidate)? {
            if file
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("dll"))
            {
                dll_paths.push(file);
            }
        }
    }
    let mut name = None;
    let mut parsed_any = false;
    let mut failures = 0usize;
    for dll in &dll_paths {
        match dotnet::read(dll) {
            Ok(Some(info)) => {
                parsed_any = true;
                if name.is_none() {
                    name = info.name;
                }
            }
            Ok(None) => {}
            Err(_) => failures += 1,
        }
    }
    if !parsed_any {
        if failures > 0 && !dll_paths.is_empty() {
            return Err(format!("{}: MOD_IO: 模组 DLL 解析失败", path.display()));
        }
        // 无 IUserMod 实现的目录在游戏内容管理器中不出现。
        return Ok(None);
    }
    // 展示名优先 IUserMod 提取值，缺省回落目录 stem；快照文本只需承载
    // 同一名称，修订快照的 effective.mod 用它做内容指纹。
    let display = name
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(stem);
    let portable_text = format!("name=\"{}\"\n", display);
    let fields = descriptor::parse_details_fields(&portable_text);
    let info = InstalledMod {
        id,
        name: display,
        icon_path: super::local_icon(&path, None),
        version: None,
        supported_version: None,
        source: source.to_string(),
        is_available: true,
    };
    Ok(Some(Entry {
        info,
        reference: path.to_string_lossy().into_owned(),
        generated: None,
        content: Some(path),
        details: descriptor::Details {
            fields,
            dependencies: Some(Vec::new()),
            replace_paths: Vec::new(),
            location_ranges: Vec::new(),
            portable_text,
        },
    }))
}

/// 版本目录：`<min>` 或 `<min>-<max>`，每段为点分数字（如 `1.0`、`1.0-1.5`）。
/// 游戏 FindAssemblies 按此形态拆分目录名并匹配 gameVersion。
fn is_versioned_dir(path: &Path) -> bool {
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    if name.is_empty() {
        return false;
    }
    let parts: Vec<&str> = name.split('-').collect();
    matches!(parts.len(), 1 | 2)
        && parts.iter().all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_digit() || byte == b'.')
        })
}

// ---------- 启用键与应用 ----------

/// 启用键：`目录名 + mono 哈希(目录全串) + .enabled`。目录全串必须与游戏
/// `Directory.GetDirectories` 返回形态逐字符一致（Windows 反斜杠、无尾分隔符）。
pub(super) fn enabled_key(mod_path: &Path) -> Result<String, String> {
    let text = mod_path.to_str().ok_or("MOD_IO: 模组路径编码无效")?;
    if text.contains(['"', '\n', '\r']) {
        return Err("MOD_IO: 模组路径含无效字符".into());
    }
    Ok(format!(
        "{}{}.enabled",
        directory_stem(mod_path),
        cgsf::mono_string_hash(text)
    ))
}

fn config_path() -> PathBuf {
    data_dir().join("userGameState.cgs")
}

fn enabled_ids(document: &cgsf::Document, entries: &[Entry]) -> Result<Vec<String>, String> {
    let mut ids = Vec::new();
    for entry in entries {
        if document.bool_value(&enabled_key(Path::new(&entry.reference))?) == Some(true) {
            ids.push(entry.info.id.clone());
        }
    }
    Ok(ids)
}

pub(super) fn active(
    executable: &Path,
    config_dir: &Path,
    known: Option<&str>,
) -> Result<Option<super::Active>, String> {
    use sha2::Digest;
    let (document, previous) = cgsf::load(&config_dir.join("userGameState.cgs"))?;
    let cache = super::online::cached_subscriptions(super::Kind::Cities.app_id());
    // 轮询只查配置与目录时间，避免每次都解析所有 DLL。
    let mut roots = workshop_dirs();
    roots.push(data_dir().join("Addons").join("Mods"));
    roots.extend(builtin_roots(
        executable.parent().ok_or("MOD_INVALID: 游戏目录无效")?,
    ));
    let mut times = Vec::new();
    for root in roots {
        let time = match fs::metadata(&root) {
            Ok(meta) => Some(meta.modified().map_err(|e| format!("MOD_IO: {e}"))?),
            Err(e) if e.kind() == io::ErrorKind::NotFound => None,
            Err(e) => return Err(format!("MOD_IO: {e}")),
        };
        times.push((root, time));
    }
    let mut hash = sha2::Sha256::new();
    hash.update(previous.as_deref().unwrap_or_default());
    hash.update(serde_json::to_vec(&(times, &cache)).map_err(|e| format!("MOD_IO: {e}"))?);
    let revision = format!("{:x}", hash.finalize());
    if known == Some(&revision) {
        return Ok(None);
    }
    let (installed, mut warnings) = scan(executable)?;
    let ids = enabled_ids(&document, &installed)?;
    let selected: std::collections::HashSet<_> = ids.iter().collect();
    let entries = installed
        .iter()
        .filter(|e| selected.contains(&e.info.id))
        .map(|e| super::ActiveEntry {
            reference: e.info.id.clone(),
            name: Some(e.info.name.clone()),
            available: true,
            id: Some(e.info.id.clone()),
        })
        .collect();
    let packs = super::load_records(&super::packs_path(super::Kind::Cities))?
        .into_iter()
        .map(|r| {
            let count = r.pack.mod_ids.len();
            let matches =
                count == selected.len() && r.pack.mod_ids.iter().all(|id| selected.contains(id));
            super::PackChoice {
                cover_ids: r.pack.mod_ids.iter().take(4).cloned().collect(),
                count,
                matches,
                locked: r.current().locks.is_some(),
                name: r.pack.name,
            }
        })
        .collect();
    let subscriptions = cache.unwrap_or_else(|e| {
        warnings.push(e);
        None
    });
    Ok(Some(super::Active {
        workshop_names: Default::default(),
        can_subscribe: cfg!(all(feature = "accounts", target_os = "windows")),
        can_unsubscribe: cfg!(all(feature = "accounts", target_os = "windows")),
        revision,
        configured: previous.is_some(),
        entries,
        packs,
        mods: installed.into_iter().map(|e| e.info).collect(),
        warnings,
        subscriptions,
    }))
}

pub(super) fn toggle(
    executable: &Path,
    known: &[String],
    enable_id: Option<&str>,
    disable_index: Option<usize>,
) -> Result<(), String> {
    let mut ids = known.to_vec();
    match (enable_id, disable_index) {
        (Some(id), None) if !ids.iter().any(|v| v == id) && ids.len() < 2000 => {
            ids.push(id.to_owned())
        }
        (None, Some(index)) if index < ids.len() => {
            ids.remove(index);
        }
        _ => return Err("MOD_INVALID: 无效的模组开关".into()),
    }
    write_ids(&ids, executable, Some(known)).map(|_| ())
}

pub(super) fn apply_ids(mod_ids: &[String], executable: &Path) -> Result<AppliedConfig, String> {
    write_ids(mod_ids, executable, None)
}

pub(super) fn write_ids(
    ids: &[String],
    executable: &Path,
    known: Option<&[String]>,
) -> Result<AppliedConfig, String> {
    ensure_stopped()?;
    let (entries, warnings) = scan(executable)?;
    if !warnings.is_empty() {
        return Err("MOD_IO: 插件扫描不完整，请检查扫描警告".into());
    }
    apply_checked(ids, &entries, known, config_path(), ensure_stopped)
}

pub(super) fn ensure_stopped() -> Result<(), String> {
    if process_exists(EXECUTABLE_STEM)? {
        return Err("MOD_GAME_RUNNING: 请先退出都市天际线再切换整合包".into());
    }
    Ok(())
}

fn apply_checked(
    ids: &[String],
    entries: &[Entry],
    known: Option<&[String]>,
    path: PathBuf,
    guard: impl FnOnce() -> Result<(), String>,
) -> Result<AppliedConfig, String> {
    let (mut document, previous) = cgsf::load(&path)?;
    if let Some(known) = known {
        if known != enabled_ids(&document, entries)? {
            return Err("MOD_INVALID: 游戏配置已变化，请刷新后重试".into());
        }
    }
    let mut selected: std::collections::HashSet<_> = ids.iter().collect();
    let mut seen = std::collections::HashSet::new();
    for entry in entries {
        if !seen.insert(&entry.info.id) {
            return Err("MOD_INVALID: 重复的插件标识".into());
        }
        let key = enabled_key(Path::new(&entry.reference))?;
        let enabled = selected.remove(&entry.info.id);
        if enabled || document.bool_value(&key) == Some(true) {
            document.set_bool(&key, enabled);
        }
    }
    if !selected.is_empty() {
        return Err("MOD_MISSING: 插件未安装".into());
    }
    if let Some(bytes) = &previous {
        atomic_write(&path.with_extension("cgs.msl.bak"), bytes)
            .map_err(|e| format!("MOD_IO: {e}"))?;
    }
    guard()?;
    if cgsf::load(&path)?.1 != previous {
        return Err("MOD_IO: 游戏配置已变化，请刷新后再试".into());
    }
    cgsf::save(&path, &document)?;
    Ok(AppliedConfig { path, previous })
}

// ---------- 进程守卫 ----------

/// 游戏运行中拒绝写设置：游戏退出时会整体覆写 userGameState.cgs。
#[cfg(target_os = "windows")]
fn process_exists(name: &str) -> Result<bool, String> {
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    const INVALID_HANDLE: HANDLE = -1isize as HANDLE;
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot == INVALID_HANDLE {
        return Err(format!("MOD_IO: {}", std::io::Error::last_os_error()));
    }
    let mut entry = PROCESSENTRY32W {
        dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
        ..unsafe { std::mem::zeroed() }
    };
    let mut result = Err("MOD_IO: 无法枚举游戏进程".into());
    unsafe {
        if Process32FirstW(snapshot, &mut entry) != 0 {
            loop {
                let length = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                if String::from_utf16_lossy(&entry.szExeFile[..length])
                    .eq_ignore_ascii_case(&format!("{name}.exe"))
                {
                    result = Ok(true);
                    break;
                }
                if Process32NextW(snapshot, &mut entry) == 0 {
                    let error = std::io::Error::last_os_error();
                    if error.raw_os_error()
                        == Some(windows_sys::Win32::Foundation::ERROR_NO_MORE_FILES as i32)
                    {
                        result = Ok(false);
                    }
                    break;
                }
            }
        }
        windows_sys::Win32::Foundation::CloseHandle(snapshot);
    }
    result
}

#[cfg(target_os = "macos")]
fn process_exists(name: &str) -> Result<bool, String> {
    std::process::Command::new("pgrep")
        .arg("-x")
        .arg(name)
        .output()
        .map_err(|e| format!("MOD_IO: {e}"))
        .and_then(|out| match out.status.code() {
            Some(0) => Ok(true),
            Some(1) => Ok(false),
            _ => Err("MOD_IO: 无法枚举游戏进程".into()),
        })
}

// ---------- 导入 ----------

/// 在提交临时目录前检查插件，避免把纯资产包安装成不可见的模组。
pub(super) fn validate_plugin(root: &Path) -> Result<(), String> {
    if mod_entry(root.to_path_buf(), "local")?.is_none() {
        return Err("MOD_INVALID: 缺少 IUserMod 插件".into());
    }
    Ok(())
}

/// 安装到用户模组目录 `Addons/Mods`，命名沿用 import 的 msl_local_ 约定，
/// 返回条目 ID。目录导入要求目标卷同盘以支撑导入守卫的原子改名。
pub(super) fn import(source: &Path, local_name: Option<&str>) -> Result<String, String> {
    let target_root = data_dir().join("Addons").join("Mods");
    let name = local_name
        .filter(|value| !value.is_empty())
        .map(|value| value.to_string())
        .or_else(|| {
            source
                .file_stem()
                .or_else(|| source.file_name())
                .and_then(|name| name.to_str())
                .map(|name| name.to_string())
        })
        .ok_or_else(|| "MOD_INVALID: 模组名称无效".to_string())?;
    let dir_name = format!("msl_local_{name}");
    import::install_into(&target_root, source, &dir_name)?;
    Ok(format!("local:{dir_name}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "通过 MSL_TEST_CITIES 指定 Cities.exe，仅扫描真实插件"]
    fn installed_plugins() {
        let path = PathBuf::from(std::env::var_os("MSL_TEST_CITIES").unwrap());
        let (entries, warnings) = scan(&path).unwrap();
        let builtin = entries
            .iter()
            .filter(|e| e.info.source == "builtin")
            .count();
        eprintln!(
            "{} plugins, {builtin} builtins, {} warnings",
            entries.len(),
            warnings.len()
        );
        assert!(entries
            .iter()
            .any(|e| e.info.id == "builtin:UnlimitedMoney"));
        let state = active(&path, &data_dir(), None).unwrap().unwrap();
        assert!(active(&path, &data_dir(), Some(&state.revision))
            .unwrap()
            .is_none());
    }

    #[test]
    fn builtin_selection_preserves_settings_and_rejects_stale_writes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("userGameState.cgs");
        let id = "builtin:UnlimitedMoney".to_string();
        let entries = [Entry {
            info: InstalledMod {
                id: id.clone(),
                name: "Money".into(),
                icon_path: None,
                source: "builtin".into(),
                version: None,
                supported_version: None,
                is_available: true,
            },
            reference: dir
                .path()
                .join("UnlimitedMoney")
                .to_string_lossy()
                .into_owned(),
            generated: None,
            content: None,
            details: descriptor::Details {
                fields: Default::default(),
                dependencies: None,
                replace_paths: vec![],
                location_ranges: Vec::new(),
                portable_text: String::new(),
            },
        }];
        let ids = vec![id];
        let apply = |selection: &[String], known: &[String]| {
            apply_checked(selection, &entries, Some(known), path.clone(), || Ok(()))
        };
        let first = apply(&ids, &[]).unwrap();
        assert!(apply(&[], &[]).is_err());
        assert!(apply(&["steam:42".into()], &ids).is_err());
        first.restore().unwrap();
        assert!(!path.exists());
        let mut document = cgsf::Document::default();
        document.set_bool("keep", true);
        cgsf::save(&path, &document).unwrap();
        apply(&ids, &[]).unwrap();
        let enabled = fs::read(&path).unwrap();
        let disabled = apply(&[], &ids).unwrap();
        let (document, _) = cgsf::load(&path).unwrap();
        assert_eq!(document.bool_value("keep"), Some(true));
        assert!(enabled_ids(&document, &entries).unwrap().is_empty());
        assert_eq!(
            fs::read(path.with_extension("cgs.msl.bak")).unwrap(),
            enabled
        );
        disabled.restore().unwrap();
        assert_eq!(fs::read(&path).unwrap(), enabled);
        assert!(apply_checked(&[], &entries, None, path.clone(), || Err(
            "MOD_GAME_RUNNING: test".into()
        ))
        .is_err());
        assert_eq!(fs::read(&path).unwrap(), enabled);
    }

    #[test]
    fn directory_stem_matches_dotnet_semantics() {
        assert_eq!(directory_stem(Path::new("E:/a/My.Mod")), "My");
        assert_eq!(directory_stem(Path::new("E:/a/Mod")), "Mod");
        assert_eq!(directory_stem(Path::new("E:/a/.hidden")), ".hidden");
        assert_eq!(directory_stem(Path::new("E:/a/b.c.d")), "b.c");
    }

    #[test]
    fn versioned_dirs_match_game_split() {
        assert!(is_versioned_dir(Path::new("x/1.0")));
        assert!(is_versioned_dir(Path::new("x/1.0-1.5")));
        assert!(!is_versioned_dir(Path::new("x/code")));
        assert!(!is_versioned_dir(Path::new("x/1-2-3")));
        assert!(!is_versioned_dir(Path::new("x/.")));
    }

    #[test]
    fn enabled_key_uses_stem_and_mono_hash() {
        // 目录 stem 与 mono 哈希逐位对拍：哈希输入是游戏 GetDirectories
        // 返回的反斜杠全串，值与逆向记录一致。
        let key = enabled_key(Path::new("E:\\Mods\\UnlimitedMoney")).unwrap();
        assert_eq!(key, "UnlimitedMoney-753794013.enabled");
    }
}
