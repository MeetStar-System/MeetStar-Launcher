//! Tauri command 层：前端唯一的调用面。
//!
//! 命令名用 Tauri 惯用的 snake_case，前端 api 层按名调用。
//! 业务失败返回 `Result<T, String>`，错误串用稳定码前缀（`APP_NOT_FOUND:`、
//! `EXECUTABLE_NOT_FOUND:`），前端按前缀分支，不依赖错误文案。

use tauri::State;

use crate::config;
use crate::library::{self, SharedLibrary};
use crate::models::{AppearanceSettings, LauncherApp};

type LibState<'a> = State<'a, SharedLibrary>;

fn with_library<T>(
    state: &LibState<'_>,
    f: impl FnOnce(&mut library::Library) -> Result<T, String>,
) -> Result<T, String> {
    let mut guard = state
        .lock()
        .map_err(|_| "库状态锁被占用（panic 中毒）".to_string())?;
    f(&mut guard)
}

// ---------- 归一化守卫 ----------
// 外观写入的唯一入口：Set 命令逐字段过这里，前端各自缓存设置语义。

mod normalize {
    /// 主题枚举名归一：只认 light/dark，其余回落当前值。
    pub fn theme(value: &str, fallback: &str) -> String {
        match value {
            "light" | "dark" => value.into(),
            _ => fallback.into(),
        }
    }

    /// 材质枚举名归一：acrylic / frosted / solid。
    pub fn material(value: &str, fallback: &str) -> String {
        match value {
            "acrylic" | "frosted" | "solid" => value.into(),
            _ => fallback.into(),
        }
    }

    /// 窗口表面归一：transparent / opaque。
    pub fn surface(value: &str, fallback: &str) -> String {
        match value {
            "transparent" | "opaque" => value.into(),
            _ => fallback.into(),
        }
    }

    /// 背景档归一：none / grid / image。
    pub fn background(value: &str, fallback: &str) -> String {
        match value {
            "none" | "grid" | "image" => value.into(),
            _ => fallback.into(),
        }
    }

    /// 强调色归一：default 或 #rrggbb（补全 # 前缀并小写），其余回落 default。
    pub fn accent(value: Option<&str>) -> String {
        let Some(v) = value.map(str::trim).filter(|s| !s.is_empty()) else {
            return "default".into();
        };
        if v.eq_ignore_ascii_case("default") {
            return "default".into();
        }

        let trimmed = if v.len() == 6 && v.chars().all(|c| c.is_ascii_hexdigit()) {
            format!("#{v}")
        } else {
            v.to_string()
        };

        let hex_ok = trimmed.len() == 7
            && trimmed.starts_with('#')
            && trimmed[1..].chars().all(|c| c.is_ascii_hexdigit());
        if hex_ok {
            trimmed.to_lowercase()
        } else {
            "default".into()
        }
    }

    /// 连续空白压成一个空格，再按 max 截断：粘贴进来的多行文本不该撑出两行。
    pub fn line(value: Option<&str>, max: usize) -> String {
        let Some(v) = value.map(str::trim).filter(|s| !s.is_empty()) else {
            return String::new();
        };
        let collapsed = v.split_whitespace().collect::<Vec<_>>().join(" ");
        collapsed.chars().take(max).collect()
    }

    pub fn clamp_i32(value: i32, min: i32, max: i32) -> i32 {
        value.clamp(min, max)
    }
}

// ---------- 应用列表 ----------

/// 整表拉取。封面以约定路径随行，前端经 asset 协议按路径取图。
#[tauri::command]
pub fn list_apps(state: LibState<'_>) -> Result<Vec<library::GameItem>, String> {
    with_library(&state, |lib| Ok(lib.items.clone()))
}

/// 保存一个条目；`original_name` 非空表示编辑（可能是改名）。
#[tauri::command]
pub fn save_app(
    state: LibState<'_>,
    app: LauncherApp,
    original_name: Option<String>,
) -> Result<library::GameItem, String> {
    with_library(&state, |lib| {
        library::save(lib, app, original_name.as_deref())
    })
}

/// 移除条目。
#[tauri::command]
pub fn remove_app(state: LibState<'_>, name: String) -> Result<bool, String> {
    with_library(&state, |lib| library::remove(lib, &name))
}

/// 扫描本机已装的 Paradox 游戏；返回新入库的条目。
#[tauri::command]
pub fn scan_games(state: LibState<'_>) -> Result<Vec<library::GameItem>, String> {
    with_library(&state, |lib| library::scan(lib))
}

/// 启动游戏。错误串带稳定码前缀：`APP_NOT_FOUND:` / `EXECUTABLE_NOT_FOUND:`。
#[tauri::command]
pub fn launch_app(state: LibState<'_>, name: String) -> Result<serde_json::Value, String> {
    let exists = with_library(&state, |lib| {
        Ok(lib.items.iter().any(|item| item.name == name))
    })?;
    if !exists {
        return Err(format!("APP_NOT_FOUND: 找不到应用「{name}」。"));
    }

    let outcome = with_library(&state, |lib| library::launch(lib, &name))
        .map_err(|e| format!("EXECUTABLE_NOT_FOUND: {e}"))?;

    // 启动成功后记住选中的游戏，重启后回到同一次
    with_library(&state, |lib| {
        lib.appearance.selected_game = name;
        config::save_appearance(&lib.appearance)
    })?;

    serde_json::to_value(outcome).map_err(|e| e.to_string())
}

/// 读取游戏安装目录声明的版本串；没有 launcher-settings.json 时返回 None。
#[tauri::command]
pub fn app_version(executable_path: String) -> Result<Option<String>, String> {
    // 版本读取在 library.rs 内部实现；这里直接复用扫描同款逻辑
    Ok(read_version(executable_path))
}

#[tauri::command]
pub fn config_path() -> String {
    config::config_file_path_for_display()
}

/// 在资源管理器里显示配置文件所在目录。目录不存在（首次运行前）时静默成功：
/// 弹出资源管理器窗口即返回，窗口是否成功打开由系统处置，宿主不跟进。
#[tauri::command]
pub fn open_config_folder() -> Result<(), String> {
    let path = config::config_file_path_for_display();
    let target = if std::path::Path::new(&path).exists() {
        path
    } else {
        // 文件还没创建时退到其父目录
        match std::path::Path::new(&path).parent() {
            Some(dir) if dir.exists() => dir.to_string_lossy().into_owned(),
            _ => return Ok(()),
        }
    };

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg("/select,")
            .arg(&target)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(&target)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        compile_error!("仅支持 Windows 与 macOS");
    }
}

// ---------- 外观设置 ----------

/// 整份外观设置拉取（页面启动时初始化用）。
#[tauri::command]
pub fn get_appearance(state: LibState<'_>) -> Result<AppearanceSettings, String> {
    with_library(&state, |lib| Ok(lib.appearance.clone()))
}

/// 整份外观设置保存：逐字段过归一化入口后落盘。
#[tauri::command]
pub fn save_appearance(state: LibState<'_>, settings: AppearanceSettings) -> Result<(), String> {
    with_library(&state, |lib| {
        let current = lib.appearance.clone();
        let mut next = settings;
        next.theme = normalize::theme(&next.theme, &current.theme);
        next.material = normalize::material(&next.material, &current.material);
        next.surface = normalize::surface(&next.surface, &current.surface);
        next.accent = normalize::accent(Some(&next.accent));
        next.background_kind =
            normalize::background(&next.background_kind, &current.background_kind);
        next.background_opacity = normalize::clamp_i32(next.background_opacity, 0, 100);
        next.background_dim = normalize::clamp_i32(next.background_dim, 0, 80);
        next.background_blur = normalize::clamp_i32(next.background_blur, 0, 24);
        next.home_title = normalize::line(Some(&next.home_title), 36);
        next.home_tagline = normalize::line(Some(&next.home_tagline), 64);
        next.sidebar_width = normalize::clamp_i32(next.sidebar_width, 208, 380);

        // 换壁纸的联动：清图退回 grid，给图进 image 档
        next.wallpaper_path = next.wallpaper_path.trim().to_string();
        if next.wallpaper_path.is_empty() && next.background_kind == "image" {
            next.background_kind = "grid".into();
        } else if !next.wallpaper_path.is_empty() {
            next.background_kind = "image".into();
        }

        lib.appearance = next;
        config::save_appearance(&lib.appearance)
    })
}

#[tauri::command]
pub fn toggle_theme(state: LibState<'_>) -> Result<(), String> {
    with_library(&state, |lib| {
        lib.appearance.theme = if lib.appearance.theme == "dark" {
            "light".into()
        } else {
            "dark".into()
        };
        config::save_appearance(&lib.appearance)
    })
}

/// 界面语言。切换后下一次取文案就走新的资源。
#[tauri::command]
pub fn set_locale(state: LibState<'_>, locale: String) -> Result<(), String> {
    with_library(&state, |lib| {
        lib.appearance.locale = locale;
        config::save_appearance(&lib.appearance)
    })
}

#[tauri::command]
pub fn set_selected_game(state: LibState<'_>, name: String) -> Result<(), String> {
    with_library(&state, |lib| {
        lib.appearance.selected_game = name.trim().to_string();
        config::save_appearance(&lib.appearance)
    })
}

/// 记一次启动。最多保留 40 条，最新的在前。
#[tauri::command]
pub fn record_launch(state: LibState<'_>, name: String, at: i64) -> Result<(), String> {
    with_library(&state, |lib| {
        lib.appearance
            .launches
            .insert(0, crate::models::LaunchRecord { name, at });
        if lib.appearance.launches.len() > 40 {
            lib.appearance.launches.truncate(40);
        }
        config::save_appearance(&lib.appearance)
    })
}

// ---------- 资源类命令（美术图 / 对话框 / 封面 / 头像） ----------

/// 选中游戏的 Steam 库横版背景图（JPEG 字节，前端拼 data URI）；没有时返回 None。
#[tauri::command]
pub fn artwork_get(executable_path: String, locale: Option<String>) -> Option<Vec<u8>> {
    crate::artwork::get_artwork(&executable_path, locale.as_deref())
}

/// 游戏封面 JPEG 字节；没有时返回 None。
#[tauri::command]
pub fn cover_get(name: String) -> Option<Vec<u8>> {
    crate::covers::for_title(&name)
}

/// Cravatar 头像 URL；邮箱为空或打码时返回 None。
#[tauri::command]
pub fn avatar_resolve(email: Option<String>, size: f64) -> Option<String> {
    crate::avatar::resolve(email.as_deref(), size)
}

/// 从本机文件读一张图；读不到或路径非法时返回 None。
#[tauri::command]
pub fn image_read(path: Option<String>) -> Option<Vec<u8>> {
    crate::avatar::try_load_image(path.as_deref())
}

#[tauri::command]
pub async fn dialog_pick_executable(app: tauri::AppHandle) -> Option<String> {
    crate::dialogs::pick_executable(&app).await
}

#[tauri::command]
pub async fn dialog_pick_folder(app: tauri::AppHandle) -> Option<String> {
    crate::dialogs::pick_folder(&app).await
}

#[tauri::command]
pub async fn dialog_pick_image(app: tauri::AppHandle) -> Option<String> {
    crate::dialogs::pick_image(&app).await
}

#[tauri::command]
pub async fn dialog_pick_wallpaper(app: tauri::AppHandle) -> Option<String> {
    crate::dialogs::pick_wallpaper(&app).await
}

// ---------- 账户装配边界 ----------
//
// 边界（AGENTS 与账户子模块的约定）：
// - 宿主不引用账户的任何数据类型，也不知道 account.* 的语义，只做「方法名 → 处理器」表分发；
//   JSON 原样转进转出，错误码由处理器以稳定码字符串返回。
// - 方法名全集以 ACCOUNT_METHODS 为准；新增方法时同步补这里与子模块分发表。
// - 账户缺席（--no-default-features）时所有调用以 ACCOUNT_UNAVAILABLE 失败。

#[cfg(feature = "accounts")]
const ACCOUNT_METHODS: &[&str] = &[
    "account.state",
    "account.restore",
    "account.signIn",
    "account.signOut",
    "account.profile",
    "account.bindings",
    "account.platforms",
    "account.steam.games",
    "account.epic.begin",
    "account.epic.status",
    "account.epic.cancel",
    "account.epic.open",
    "account.bind",
    "account.unbind",
    "account.register",
    "account.newsletter.get",
    "account.newsletter.set",
    "account.eula",
];

#[cfg(feature = "accounts")]
#[tauri::command]
pub fn modules_list() -> Vec<String> {
    // feature 打开即子模块源码已编译进 account-bridge（编译期包含，能开 feature
    // 就意味着子模块已检出），账户模块随构建分发
    vec!["accounts".into()]
}

/// 账户统一入口。阻塞式 command：装配壳内部起临时运行时驱动一次分发，
/// 会话/绑定都是单次网络往返（15s 超时上限）；Epic 设备码长轮询在装配壳的
/// 后台任务里，不在调用线程上等待。
#[cfg(feature = "accounts")]
#[tauri::command]
pub fn account_invoke(
    method: String,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let bare_method = method
        .strip_prefix("account.")
        .ok_or_else(|| format!("METHOD_NOT_FOUND: 未知账户方法: {method}"))?;
    if !ACCOUNT_METHODS.contains(&method.as_str()) {
        return Err(format!("METHOD_NOT_FOUND: 未知账户方法: {method}"));
    }

    let data_directory = crate::config::default_directory()
        .to_string_lossy()
        .into_owned();
    account_bridge::invoke_sync(&bare_method, &payload, &data_directory)
        .map(|value| value.unwrap_or(serde_json::Value::Null))
}

#[cfg(not(feature = "accounts"))]
#[tauri::command]
pub fn modules_list() -> Vec<String> {
    Vec::new()
}

#[cfg(not(feature = "accounts"))]
#[tauri::command]
pub fn account_invoke(
    _method: String,
    _payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    Err("ACCOUNT_UNAVAILABLE: 当前构建未包含账户模块".into())
}

/// 版本读取的薄封装（read_version_label 在 library.rs 内部，未导出）。
fn read_version(executable_path: String) -> Option<String> {
    library::version_label_for(&executable_path)
}

#[cfg(test)]
mod tests {
    use super::normalize;

    #[test]
    fn accent_accepts_hex_and_prefixless() {
        assert_eq!(normalize::accent(Some("#AABBCC")), "#aabbcc");
        assert_eq!(normalize::accent(Some("aabbcc")), "#aabbcc");
        assert_eq!(normalize::accent(Some("default")), "default");
        assert_eq!(normalize::accent(Some("zzz")), "default");
        assert_eq!(normalize::accent(None), "default");
    }

    #[test]
    fn line_collapses_whitespace_and_truncates() {
        assert_eq!(normalize::line(Some("  a   b  "), 36), "a b");
        assert_eq!(normalize::line(Some("一二三四五"), 3), "一二三");
        assert_eq!(normalize::line(Some("   "), 36), "");
        assert_eq!(normalize::line(None, 36), "");
    }

    #[test]
    fn enums_fall_back() {
        assert_eq!(normalize::theme("classic", "dark"), "dark");
        assert_eq!(normalize::material("glass", "solid"), "solid");
        assert_eq!(normalize::background("wallpaper", "grid"), "grid");
    }
}
