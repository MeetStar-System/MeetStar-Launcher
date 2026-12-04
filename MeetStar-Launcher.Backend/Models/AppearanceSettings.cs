namespace MeetStar_Launcher.Backend.Models;

/// <summary>
/// 外观与行为设置的持久化形状。写入 <c>%LOCALAPPDATA%\MeetStar-Launcher\appearance.json</c>。
/// 与原前端分散在 localStorage 的若干键合并成一份文件：桌面应用里没有任何理由按项拆文件，
/// 拆开只会让「重置」与备份变成多份文件的合并问题。
/// </summary>
public sealed class AppearanceSettings
{
    /// <summary>"light" / "dark"</summary>
    public string Theme { get; set; } = "light";

    /// <summary>"acrylic" / "frosted" / "solid"</summary>
    public string Material { get; set; } = "acrylic";

    /// <summary>
    /// "transparent" / "opaque"。透明档透出桌面并由系统合成亚克力，
    /// 代价是分层窗口会关掉 ClearType；实体档在进程内画底图，文字保持锐利。
    /// </summary>
    public string Surface { get; set; } = "transparent";

    /// <summary>"default" 或 #rrggbb</summary>
    public string Accent { get; set; } = "default";

    /// <summary>"none" / "grid" / "image"</summary>
    public string BackgroundKind { get; set; } = "grid";

    /// <summary>透明档叠多少窗口底色（0–100），0 表示完全透出桌面。</summary>
    public int BackgroundOpacity { get; set; }

    /// <summary>底图遮罩的不透明度（0–80），保证图片上的文字仍可读。</summary>
    public int BackgroundDim { get; set; } = 35;

    /// <summary>底图模糊半径（0–24px）。</summary>
    public int BackgroundBlur { get; set; }

    /// <summary>
    /// 用户选的本机背景图路径。空串表示没有选图。
    /// 原前端把图片存进 IndexedDB（localStorage 装不下几 MB 的图）；桌面应用直接引用原路径，
    /// 换图只改这一个字段。原图被删或移走时按「没有底图」处理，不复制副本到用户目录。
    /// </summary>
    public string WallpaperPath { get; set; } = string.Empty;

    /// <summary>首页是否用选中游戏的横版库背景图。</summary>
    public bool HomeArt { get; set; } = true;

    /// <summary>自定义首页标题；空串表示用语言包默认值。</summary>
    public string HomeTitle { get; set; } = string.Empty;

    /// <summary>自定义首页副标题；空串表示用语言包默认值。</summary>
    public string HomeTagline { get; set; } = string.Empty;

    /// <summary>启动时静默扫描本机已装的 Paradox 游戏。</summary>
    public bool ScanOnStart { get; set; } = true;

    /// <summary>"zh-CN" / "en-US"</summary>
    public string Locale { get; set; } = string.Empty;

    /// <summary>上次选中的游戏名；重启后回到同一款。</summary>
    public string SelectedGame { get; set; } = string.Empty;

    /// <summary>侧栏是否展开。</summary>
    public bool SidebarExpanded { get; set; }

    /// <summary>侧栏展开时的宽度（208–380）。</summary>
    public int SidebarWidth { get; set; } = 264;

    /// <summary>设置页上次停留的分区。</summary>
    public string SettingsSection { get; set; } = "theme";

    /// <summary>最近一次启动记录，最新的在前。用于首页与详情页的时间线。</summary>
    public List<LaunchRecord> Launches { get; set; } = [];
}

/// <summary>一次启动记录。宿主没有运行状态通道，启动时刻由界面自己记。</summary>
public sealed class LaunchRecord
{
    public string Name { get; set; } = string.Empty;

    /// <summary>Unix 毫秒时间戳。</summary>
    public long At { get; set; }
}
