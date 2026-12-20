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
use super::hoi4::{AppliedConfig, Entry};
use super::import;
use super::{atomic_write, descriptor, InstalledMod};

const APP_ID: &str = "255710";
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
    Path::new(executable_path)
        .file_stem()
        .is_some_and(|stem| stem.eq_ignore_ascii_case(EXECUTABLE_STEM))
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
                .join(APP_ID)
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

/// 扫描全部模组根。条目 ID：`local:<目录名>`、`steam:<工坊 ID>`；内置模组
/// 以 `builtin:<目录名>` 列出仅供展示，整合包引用会在应用时拒绝。
/// `game_dir` 为游戏可执行文件所在目录，内置根由它推导。
pub(super) fn scan(game_dir: &Path) -> Result<(Vec<Entry>, Vec<String>), String> {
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

/// 仅扫描用户模组根（local 条目）；内置根需要游戏目录，工坊条目不参与
/// 依赖分析，供整合包分析在库外调用。
pub(super) fn scan_user_only() -> Result<(Vec<Entry>, Vec<String>), String> {
    let user_root = data_dir().join("Addons").join("Mods");
    let mut entries = Vec::new();
    let mut warnings = Vec::new();
    for path in children(&user_root)? {
        if path.is_dir() && !is_underscored(&path) {
            push_entry(&mut entries, &mut warnings, path, "local");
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

/// 启动应用入口：先校验游戏未运行再按本机扫描写启用键。锁定修订仅存历史，
/// 启用键只认本机真实目录路径。
pub(super) fn apply_ids(mod_ids: &[String], game_dir: &Path) -> Result<AppliedConfig, String> {
    if is_game_running() {
        return Err("MOD_GAME_RUNNING: 请先退出都市天际线再切换整合包".into());
    }
    let (entries, _) = scan(game_dir)?;
    apply_checked(mod_ids, &entries)
}

/// 写键核心：选中写 true，其余本机可见且当前为 true 的写 false，
/// 未出现键保持缺省 false。整文件读改写，其余字典条目字节级保留。
fn apply_checked(mod_ids: &[String], entries: &[Entry]) -> Result<AppliedConfig, String> {
    let path = data_dir().join("userGameState.cgs");
    let mut document = cgsf::load(&path)?;
    let selected: std::collections::HashSet<_> = mod_ids.iter().cloned().collect();
    let mut referenced = 0usize;
    for entry in entries {
        if entry.info.source == "builtin" {
            continue;
        }
        if !selected.contains(&entry.info.id) {
            continue;
        }
        referenced += 1;
        let key = enabled_key(Path::new(&entry.reference))?;
        document.set_bool(&key, true);
    }
    if referenced != selected.len() {
        let missing: Vec<_> = selected
            .iter()
            .filter(|id| !entries.iter().any(|entry| &entry.info.id == *id))
            .cloned()
            .collect();
        return Err(format!("MOD_MISSING: {}", missing.join(", ")));
    }
    for entry in entries {
        if entry.info.source == "builtin" || selected.contains(&entry.info.id) {
            continue;
        }
        let key = enabled_key(Path::new(&entry.reference))?;
        if document.bool_value(&key) == Some(true) {
            document.set_bool(&key, false);
        }
    }
    let previous = match fs::read(&path) {
        Ok(bytes) => Some(bytes),
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(format!("MOD_IO: {e}")),
    };
    if let Some(bytes) = &previous {
        atomic_write(&path.with_extension("cgs.msl.bak"), bytes)
            .map_err(|e| format!("MOD_IO: {e}"))?;
    }
    cgsf::save(&path, &document)?;
    Ok(AppliedConfig { path, previous })
}

// ---------- 进程守卫 ----------

/// 游戏运行中拒绝写设置：游戏退出时会整体覆写 userGameState.cgs。
fn is_game_running() -> bool {
    process_exists(EXECUTABLE_STEM)
}

#[cfg(target_os = "windows")]
fn process_exists(name: &str) -> bool {
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    const INVALID_HANDLE: HANDLE = -1isize as HANDLE;
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot == INVALID_HANDLE {
        return false;
    }
    let mut entry = PROCESSENTRY32W {
        dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
        ..unsafe { std::mem::zeroed() }
    };
    let mut found = false;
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
                    found = true;
                    break;
                }
                if Process32NextW(snapshot, &mut entry) == 0 {
                    break;
                }
            }
        }
        windows_sys::Win32::Foundation::CloseHandle(snapshot);
    }
    found
}

#[cfg(target_os = "macos")]
fn process_exists(name: &str) -> bool {
    std::process::Command::new("pgrep")
        .arg("-x")
        .arg(name)
        .output()
        .map(|out| out.status.success())
        .unwrap_or(false)
}

// ---------- 导入 ----------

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

    fn temp_root() -> PathBuf {
        let root = std::env::temp_dir().join(format!("msl-cs-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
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
