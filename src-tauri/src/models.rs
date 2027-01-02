//! 启动器中的一个可启动应用条目。
//!
//! JSON 序列化为 camelCase，配置文件字段名以此为准（见 README「配置存储」）。

use serde::{Deserialize, Serialize};

/// 实例标识随条目持久化，不依赖用户可改的名称。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Instance {
    pub instance_id: String,
    pub game_id: String,
    pub preferred_pack: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LauncherApp {
    #[serde(default, flatten)]
    pub instance: Instance,
    /// 显示名称（唯一键）。
    pub name: String,
    /// 可执行文件路径。
    pub executable_path: String,
    /// 启动参数（可选）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub arguments: Option<String>,
    /// 工作目录（可选，默认取可执行文件所在目录）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub working_directory: Option<String>,
    /// 图标路径（可选）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon_path: Option<String>,
    /// 仅保存经游戏设置服务确认的独立值，缺少的字段沿用官启配置。
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub game_overrides: std::collections::BTreeMap<String, String>,
}

/// 一次启动记录。宿主没有运行状态通道，启动时刻由界面自己记。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchRecord {
    pub name: String,
    /// Unix 毫秒时间戳。
    pub at: i64,
}

/// 外观与行为设置的持久化形状。写入 `%LOCALAPPDATA%\MeetStar-Launcher\appearance.json`；
/// 新增字段必须带默认值，旧配置文件缺字段时按默认档回落，不让损坏的数据挡住启动。
/// 字段默认值集中在 `Default`：serde 的容器级 `default` 展开到这里，旧配置缺字段
/// 一律按这里的当前默认档回落。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppearanceSettings {
    /// 主窗口装饰模式，旧配置按系统选择。
    #[serde(default = "default_window_frame")]
    pub window_frame: String,
    /// 未配置时先询问，防止意外结束后台任务。
    #[serde(default = "default_close_behavior")]
    pub close_behavior: String,
    /// 默认随游戏进入后台，旧配置仍可在启动器设置中关闭。
    #[serde(default = "default_hide_on_launch")]
    pub hide_on_launch: bool,
    /// 启动前优化默认为关闭，游戏可独立覆盖。
    #[serde(default)]
    pub memory_optimization: MemoryOptimization,
    #[serde(default = "default_toast_position")]
    pub toast_position: String,
    /// 纯自绘窗口半径，单位为逻辑像素。
    #[serde(default = "default_window_radius")]
    pub window_radius: i32,
    /// 模组列表密度，旧配置默认标准间距。
    #[serde(default = "default_mod_density")]
    pub mod_list_density: String,
    /// "light" / "dark" / "system"
    pub theme: String,
    /// "acrylic" / "frosted" / "solid"
    pub material: String,
    /// "transparent" / "opaque"
    pub surface: String,
    /// "default" 或 #rrggbb
    pub accent: String,
    /// "none" / "grid" / "image"
    pub background_kind: String,
    /// 透明档叠多少窗口底色（0–100），默认 60；0 表示完全透出桌面。
    pub background_opacity: i32,
    /// 在透明档的游戏页显示半透明游戏背景图。
    #[serde(default)]
    pub show_game_artwork_in_transparent: bool,
    /// 在「无」档的游戏页显示游戏背景图。
    #[serde(default)]
    pub show_game_artwork_in_grid: bool,
    /// 底图遮罩的不透明度（0–100），保证图片上的文字仍可读。
    pub background_dim: i32,
    /// 底图模糊半径（0–24px）。
    pub background_blur: i32,
    /// 用户选的本机背景图路径；空串表示没有选图。
    pub wallpaper_path: String,
    /// 首页是否用选中游戏的横版库背景图。
    pub home_art: bool,
    /// 自定义首页标题；空串表示用语言包默认值。
    pub home_title: String,
    /// 自定义首页副标题；空串表示用语言包默认值。
    pub home_tagline: String,
    /// 旧配置继续共用官方目录。仅配置切换命令可修改。
    #[serde(default)]
    pub independent_game_config: bool,
    /// 已初始化游戏的配置摘要，区分首次缺文件与副本丢失。
    #[serde(default)]
    pub game_config_copies: std::collections::BTreeMap<String, String>,
    /// 启动时静默扫描本机已装的 Paradox 游戏。
    pub scan_on_start: bool,
    /// "zh-CN" / "en-US"
    pub locale: String,
    /// 上次选中的游戏名；重启后回到同一次。
    pub selected_game: String,
    /// 侧栏是否展开。
    pub sidebar_expanded: bool,
    /// 侧栏展开时的宽度（208–380）。
    pub sidebar_width: i32,
    /// 设置页上次停留的分区。
    pub settings_section: String,
    /// 日志落盘阈值："debug" / "info" / "warn" / "error"；低于它的行不落盘也不推前端。
    pub log_level: String,
    /// 日志归档保留天数，0 表示永久保留。
    #[serde(default = "default_log_retention_days")]
    pub log_retention_days: u16,
    /// 最近一次启动记录，最新的在前。
    pub launches: Vec<LaunchRecord>,
}

/// 按条目名称覆盖全局开关，缺键时跟随全局。
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct MemoryOptimization {
    pub enabled: bool,
    pub games: std::collections::BTreeMap<String, bool>,
}

fn default_hide_on_launch() -> bool {
    true
}
fn default_toast_position() -> String {
    "center".into()
}

fn default_close_behavior() -> String {
    "ask".into()
}

fn default_window_frame() -> String {
    #[cfg(windows)]
    if windows_version::OsVersion::current().build < 22000 {
        return "custom".into();
    }
    "customShadow".into()
}

fn default_window_radius() -> i32 {
    8
}

fn default_log_retention_days() -> u16 {
    30
}

fn default_mod_density() -> String {
    "standard".into()
}

impl Default for AppearanceSettings {
    fn default() -> Self {
        Self {
            window_frame: default_window_frame(),
            close_behavior: default_close_behavior(),
            hide_on_launch: true,
            memory_optimization: MemoryOptimization::default(),
            toast_position: default_toast_position(),
            window_radius: default_window_radius(),
            mod_list_density: default_mod_density(),
            theme: "light".into(),
            material: "acrylic".into(),
            surface: "transparent".into(),
            accent: "default".into(),
            background_kind: "grid".into(),
            background_opacity: 60,
            show_game_artwork_in_transparent: false,
            show_game_artwork_in_grid: false,
            background_dim: 35,
            background_blur: 0,
            wallpaper_path: String::new(),
            home_art: true,
            home_title: String::new(),
            home_tagline: String::new(),
            independent_game_config: false,
            game_config_copies: Default::default(),
            scan_on_start: true,
            locale: String::new(),
            selected_game: String::new(),
            sidebar_expanded: false,
            sidebar_width: 264,
            settings_section: "theme".into(),
            log_level: "info".into(),
            log_retention_days: default_log_retention_days(),
            launches: Vec::new(),
        }
    }
}
