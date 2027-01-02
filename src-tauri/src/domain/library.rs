//! 游戏库：加载、保存、探测、启动的唯一入口。
//!
//! 界面（前端）不直接调 config / detection / launcher 各模块，否则「保存失败」
//! 与「启动失败」的提示会各写一遍，且顺序容易错（先改内存后落盘 vs 反过来）。
//!
//! 库状态变更后由 `crate::bus` 发布 `apps.changed` / `appearance.changed`，
//! 前端经订阅刷新；首屏主动读取整表，已就绪的窗口刷新时由 `bus::bridge::push_initial_state` 补发。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;

use crate::bus::event::{Event, APPEARANCE_CHANGED, APPS_CHANGED};
use crate::domain::config;
use crate::domain::detection;
use crate::domain::launcher;
use crate::models::{AppearanceSettings, LauncherApp};

const MAX_SETTINGS_BYTES: u64 = 1024 * 1024;
const MAX_VERSION_LENGTH: usize = 80;

/// 库里的一个条目：封面、首字母、版本、上次启动时间都在这里算好。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameItem {
    #[serde(flatten)]
    pub instance: crate::models::Instance,
    pub name: String,
    pub executable_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub arguments: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub working_directory: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon_path: Option<String>,
    /// 独立设置通过 game_preferences 单独读取，普通条目编辑不接收这些值。
    #[serde(skip)]
    pub(crate) game_overrides: std::collections::BTreeMap<String, String>,
    /// 名字取不到首字时的兜底，也给没有封面的卡片当徽标。
    pub initial: String,
    /// 安装目录声明的版本串（已带 v 前缀）；没有时为 null，卡片不显示版本行。
    pub version: Option<String>,
    /// 上次启动时间（Unix 毫秒）；没有时为 null。
    pub last_launch: Option<i64>,
    /// 封面按名字约定的静态资源路径；没有时为 null，前端回退首字母徽标。
    pub cover: Option<String>,
}

impl GameItem {
    fn new(app: &LauncherApp) -> Self {
        let trimmed = app.name.trim();
        let initial = trimmed
            .chars()
            .next()
            .map(|c| c.to_uppercase().to_string())
            .unwrap_or_else(|| "?".into());

        Self {
            instance: if app.instance.instance_id.is_empty() {
                super::instances::identity(&app.executable_path)
            } else {
                app.instance.clone()
            },
            name: app.name.clone(),
            executable_path: app.executable_path.clone(),
            arguments: app.arguments.clone(),
            working_directory: app.working_directory.clone(),
            icon_path: app.icon_path.clone(),
            game_overrides: app.game_overrides.clone(),
            initial,
            version: None,
            last_launch: None,
            cover: cover_for(&app.name),
        }
    }
}

/// 游戏库状态：条目表 + 外观设置（含启动记录）共用一把锁。
/// Tauri command 都在单线程 command 上下文执行，Mutex 保护跨命令一致性。
pub struct Library {
    pub items: Vec<GameItem>,
    pub appearance: AppearanceSettings,
}

impl Library {
    fn persist_apps(&self) -> Result<(), String> {
        let apps: Vec<LauncherApp> = self
            .items
            .iter()
            .map(|item| LauncherApp {
                instance: item.instance.clone(),
                name: item.name.clone(),
                executable_path: item.executable_path.clone(),
                arguments: item.arguments.clone(),
                working_directory: item.working_directory.clone(),
                icon_path: item.icon_path.clone(),
                game_overrides: item.game_overrides.clone(),
            })
            .collect();
        config::save_apps(&apps)
    }
}

/// 全局库状态。Tauri command 经 `State<Mutex<Library>>` 访问。
pub type SharedLibrary = Mutex<Library>;

/// 装配库状态：加载配置与外观，并应用外观里持久化的日志阈值。
///
/// 阈值必须在任何依赖库产生日志之前生效（`logging::init` 先注册 backend），
/// 所以放在这里而不是 `save_appearance`：冷启动时没有保存动作。
pub fn init_library() -> SharedLibrary {
    let apps = config::load_migrated_apps().unwrap_or_else(|e| {
        crate::logging::warn("library", &format!("config.json 读取失败，按空库处理: {e}"));
        Vec::new()
    });
    let mut appearance = config::load_appearance();
    appearance.log_retention_days =
        crate::commands::normalize::log_retention(appearance.log_retention_days, 30);
    crate::logging::archive::configure(appearance.log_retention_days);
    if let Some(level) = crate::logging::LogLevel::parse(&appearance.log_level) {
        crate::logging::set_level(level);
    }

    // 先迁移原有名称键，改名和同名重建时不继承其他实例的覆盖。
    let mut migrated_memory = false;
    for app in &apps {
        let games = &mut appearance.memory_optimization.games;
        if let Some(value) = games.remove(&app.name) {
            migrated_memory = true;
            games
                .entry(app.instance.instance_id.clone())
                .or_insert(value);
        }
    }
    if migrated_memory {
        if let Err(e) = config::save_appearance(&appearance) {
            crate::logging::warn("library", &format!("内存覆盖迁移写入失败: {e}"))
        }
    }
    let items: Vec<GameItem> = apps
        .iter()
        .map(|app| {
            let mut item = GameItem::new(app);
            item.version = read_version_label(&app.executable_path);
            item.last_launch = appearance
                .launches
                .iter()
                .find(|record| record.name == app.name)
                .map(|record| record.at);
            item
        })
        .collect();

    Mutex::new(Library { items, appearance })
}

/// 按名字找条目下标。名字是唯一键。
fn find_index(items: &[GameItem], name: &str) -> Option<usize> {
    items.iter().position(|item| item.name == name)
}

/// 保存一个条目：`original_name` 非空表示编辑已有条目（可能是改名），
/// 为空表示新增。落盘失败时返回错误，由调用方提示。
pub fn save(
    lib: &mut Library,
    app: LauncherApp,
    original_name: Option<&str>,
) -> Result<GameItem, String> {
    let lookup = original_name.unwrap_or(app.name.as_str());
    let previous = lib.items.clone();
    let mut item = GameItem::new(&app);
    if let Some(old) = lib.items.iter().find(|i| i.name == lookup) {
        if app.instance.instance_id.is_empty() {
            if old.instance.game_id == item.instance.game_id {
                item.instance = old.instance.clone()
            } else {
                return Err("INVALID_PARAMS: 请为不同游戏新建实例".into());
            }
        }
        if old.name != app.name && lib.items.iter().any(|i| i.name == app.name) {
            return Err("INVALID_PARAMS: 名称已存在".into());
        }
    }
    item.game_overrides = lib
        .items
        .iter()
        .find(|old| old.name == lookup && old.executable_path == app.executable_path)
        .map(|old| old.game_overrides.clone())
        .unwrap_or_default();
    item.version = read_version_label(&app.executable_path);
    item.last_launch = lib
        .appearance
        .launches
        .iter()
        .find(|record| record.name == app.name)
        .map(|record| record.at);

    if let Some(index) = find_index(&lib.items, lookup) {
        lib.items[index] = item.clone();
    } else {
        lib.items.push(item.clone());
    }

    if let Err(err) = lib.persist_apps() {
        lib.items = previous;
        return Err(format!("CONFIG_IO: {err}"));
    }
    crate::bus::publish(Event::host(APPS_CHANGED, &lib.items));
    Ok(item)
}

/// 在库锁内核对条目与快照。条目写入失败时回滚内存，共用字段已落盘则提示部分成功。
pub(crate) fn game_preferences(
    lib: &mut Library,
    name: &str,
    documents: &Path,
    monitors: &[String],
    edit: Option<super::preferences::Edit>,
) -> Result<Option<super::preferences::Preferences>, String> {
    let index = find_index(&lib.items, name).ok_or("APP_NOT_FOUND:")?;
    if edit.is_some() {
        super::mods::game_config::ensure_writable(lib)?;
    }
    let Some(kind @ super::mods::Kind::Paradox(_)) =
        super::mods::game_kind(&lib.items[index].executable_path)
    else {
        return Ok(None);
    };
    let dir = super::mods::game_config::directory(lib, kind, documents)?;
    let item = &lib.items[index];
    let exe = Path::new(&item.executable_path);
    let result = super::preferences::access(
        exe,
        &dir,
        monitors,
        edit,
        &item.game_overrides,
        super::preferences::verified_options(exe),
    )?;
    if let Some(prefs) = &result {
        if prefs.overrides != item.game_overrides {
            let old = std::mem::replace(
                &mut lib.items[index].game_overrides,
                prefs.overrides.clone(),
            );
            if let Err(error) = lib.persist_apps() {
                lib.items[index].game_overrides = old;
                let code = if prefs.shared_written {
                    "GAME_SETTINGS_PARTIAL"
                } else {
                    "GAME_SETTINGS_IO"
                };
                return Err(format!("{code}: {error}"));
            }
            crate::bus::publish(Event::host(APPS_CHANGED, &lib.items));
        }
    }
    Ok(result)
}

/// 按名字移除。只从库里摘掉，不动磁盘上的文件。
pub fn remove(lib: &mut Library, name: &str) -> Result<bool, String> {
    let Some(index) = find_index(&lib.items, name) else {
        return Ok(false);
    };
    super::instances::writable(&lib.items[index].executable_path)?;
    let old = lib.items.remove(index);
    if let Err(err) = lib.persist_apps() {
        lib.items.insert(index, old);
        return Err(format!("CONFIG_IO: {err}"));
    }
    crate::bus::publish(Event::host(APPS_CHANGED, &lib.items));
    Ok(true)
}

/// 扫描本机已装的 Paradox 游戏并合并入库：按可执行文件路径去重，只收新的。
/// 保留暂时离线的安装目录，扫描只追加新实例。
/// 返回新入库的条目列表，空列表表示没有发现新游戏。
pub fn scan(lib: &mut Library) -> Result<Vec<GameItem>, String> {
    let mut fresh = Vec::new();
    for app in detection::detect() {
        let exists = lib.items.iter().any(|item| {
            item.executable_path
                .eq_ignore_ascii_case(&app.executable_path)
        });
        if exists || lib.items.iter().any(|i| i.name == app.name) {
            continue;
        }

        let mut item = GameItem::new(&app);
        item.version = read_version_label(&app.executable_path);
        lib.items.push(item.clone());
        fresh.push(item);
    }

    if !fresh.is_empty() {
        if let Err(e) = lib.persist_apps() {
            lib.items.truncate(lib.items.len() - fresh.len());
            return Err(e);
        }
        crate::bus::publish(Event::host(APPS_CHANGED, &lib.items));
    }

    Ok(fresh)
}

/// 启动游戏并记录时间。失败向上抛，由调用方翻译成提示文案。
pub fn launch(
    lib: &mut Library,
    name: &str,
    developer_mode: bool,
    should_resume: bool,
    debug: Option<bool>,
    task: Option<u64>,
) -> Result<launcher::LaunchOutcome, String> {
    let mut app = {
        let Some(index) = find_index(&lib.items, name) else {
            return Err(format!("库里没有这个条目: {name}"));
        };
        LauncherApp {
            name: lib.items[index].name.clone(),
            executable_path: lib.items[index].executable_path.clone(),
            arguments: lib.items[index].arguments.clone(),
            working_directory: lib.items[index].working_directory.clone(),
            icon_path: lib.items[index].icon_path.clone(),
            instance: lib.items[index].instance.clone(),
            game_overrides: lib.items[index].game_overrides.clone(),
        }
    };

    if let Some(debug) = debug {
        app.game_overrides
            .insert("debugMode".into(), if debug { "on" } else { "off" }.into());
    }
    let outcome = launcher::launch(&app, developer_mode, should_resume, task)?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    lib.appearance.launches.insert(
        0,
        crate::models::LaunchRecord {
            name: name.to_string(),
            at: now,
        },
    );
    // 启动记录随 appearance.json 落盘；写失败不影响已拉起的游戏
    if let Err(e) = config::save_appearance(&lib.appearance) {
        crate::logging::warn("library", &format!("启动记录落盘失败: {e}"));
    }
    if let Some(index) = find_index(&lib.items, name) {
        lib.items[index].last_launch = Some(now);
    }
    crate::bus::publish(Event::host(APPEARANCE_CHANGED, &lib.appearance));
    Ok(outcome)
}

/// 版本读取的对外薄封装：command 层 `app_version` 用。
pub fn version_label_for(executable_path: &str) -> Option<String> {
    read_version_label(executable_path)
}

/// 条目的可执行文件是否仍在磁盘上。空路径视为存在：路径损坏的条目
/// 由启动链的 `EXECUTABLE_NOT_FOUND` 报错兜底，扫描不替用户做删除决定。
#[cfg(test)]
fn executable_exists(item: &GameItem) -> bool {
    item.executable_path.trim().is_empty() || Path::new(&item.executable_path).is_file()
}

/// 读取 Paradox 游戏安装目录 launcher-settings.json 的版本串并补 v 前缀。
/// 配置里的路径不是绝对路径（手改坏了）按没有版本处理，条目仍可启动。
fn read_version_label(executable_path: &str) -> Option<String> {
    let exe = Path::new(executable_path);
    let exe_dir: PathBuf = if exe.is_absolute() {
        exe.parent()?.to_path_buf()
    } else {
        return None;
    };

    let settings_path = exe_dir.join("launcher-settings.json");
    let Ok(metadata) = fs::metadata(&settings_path) else {
        return None;
    };
    if metadata.len() == 0 || metadata.len() > MAX_SETTINGS_BYTES {
        return None;
    }

    let text = fs::read_to_string(&settings_path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;

    // rawVersion 是给启动器用的短版本；version 是带代号的长展示串，放最后兜底
    let raw = ["rawVersion", "version"].iter().find_map(|key| {
        let s = value.get(*key)?.as_str()?.trim();
        if s.is_empty() {
            return None;
        }
        Some(s.chars().take(MAX_VERSION_LENGTH).collect::<String>())
    })?;

    // 版本串统一带 v 前缀：EU4 的 rawVersion 自带 v，HoI4 的不带
    let label = if raw.starts_with('v') || raw.starts_with('V') {
        raw
    } else {
        format!("v{raw}")
    };
    Some(label)
}

/// 封面按名字约定匹配：标题 slug 化（小写、非字母数字折成 `-`）后在
/// 资源目录里找同名 jpg。规则与 scripts/prepare-covers.ps1 保持一致。
fn cover_for(name: &str) -> Option<String> {
    let slug = slugify(name);
    if slug.is_empty() {
        return None;
    }
    let path = format!("covers/{slug}.jpg");
    // 资源是否真的存在由前端回退逻辑处理；这里只给约定路径
    Some(path)
}

fn slugify(name: &str) -> String {
    let mut slug = String::new();
    let mut last_dash = true;
    for c in name.chars() {
        if c.is_alphanumeric() {
            for lower in c.to_lowercase() {
                slug.push(lower);
            }
            last_dash = false;
        } else if !last_dash {
            slug.push('-');
            last_dash = true;
        }
    }
    while slug.ends_with('-') {
        slug.pop();
    }
    slug
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renamed_instance_keeps_identity_and_removed_id_never_falls_back_to_name() {
        use super::super::instances::resolve;
        let mut original = item("renamed", "game.exe");
        original.instance.instance_id = "original".into();
        let mut replacement = item("old", "game.exe");
        replacement.instance.instance_id = "replacement".into();
        let mut lib = Library {
            items: vec![replacement, original],
            appearance: Default::default(),
        };
        assert_eq!(
            resolve(&lib, "old", Some("original")).unwrap().name,
            "renamed"
        );
        lib.items.pop();
        assert!(resolve(&lib, "old", Some("original")).is_err());
        assert_eq!(
            resolve(&lib, "old", None).unwrap().instance.instance_id,
            "replacement"
        );
    }

    fn item(name: &str, executable_path: &str) -> GameItem {
        GameItem::new(&LauncherApp {
            name: name.into(),
            executable_path: executable_path.into(),
            arguments: None,
            working_directory: None,
            icon_path: None,
            instance: Default::default(),
            game_overrides: Default::default(),
        })
    }

    /// exe 存在的条目保留；路径损坏（空串）的条目保留，由启动链兜底报错。
    #[test]
    fn executable_exists_keeps_live_and_broken_entries() {
        let install = tempfile::tempdir().unwrap();
        let exe = install.path().join("game.exe");
        std::fs::write(&exe, []).unwrap();

        assert!(executable_exists(&item("live", &exe.to_string_lossy())));
        assert!(executable_exists(&item("broken", "")));
        assert!(!executable_exists(&item(
            "uninstalled",
            &install.path().join("missing.exe").to_string_lossy()
        )));
    }
}
