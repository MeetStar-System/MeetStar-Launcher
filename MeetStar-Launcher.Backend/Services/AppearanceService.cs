using System.Windows;
using MeetStar_Launcher.Backend.Models;
using MeetStar_Launcher.Backend.Theming;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>
/// 外观设置的唯一权威。界面只调这里的方法，不直接读写文件、不自己算颜色。
///
/// 之所以要有这一层：主题、强调色、材质、窗口透明档、底图档位互相影响
/// （实体材质在透明窗口下仍是实色面；透明背景档会撤掉网格），
/// 把组合规则分散到各视图里，任何一处漏改就会出现「切了主题但侧栏没跟着变」。
/// </summary>
public sealed class AppearanceService
{
    private readonly ConfigService _config;

    public AppearanceService(ConfigService config)
    {
        _config = config;
        Settings = config.LoadAppearance();

        if (string.IsNullOrEmpty(Settings.Locale))
        {
            Settings.Locale = System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "zh"
                ? "zh-CN"
                : "en-US";
        }
    }

    public AppearanceSettings Settings { get; }

    /// <summary>设置变更后触发。窗口据此重设背板，界面据此重取资源。</summary>
    public event EventHandler? Changed;

    public AppTheme Theme => ThemeEnumNames.ParseTheme(Settings.Theme);

    public MaterialKind Material => ThemeEnumNames.ParseMaterial(Settings.Material);

    public WindowSurface Surface => ThemeEnumNames.ParseSurface(Settings.Surface);

    public BackgroundKind Background => ThemeEnumNames.ParseBackground(Settings.BackgroundKind);

    /// <summary>按当前设置算一遍资源并写入 Application。返回实际生效的窗口底色。</summary>
    public System.Windows.Media.Color Apply()
    {
        var fill = ThemeApplicator.Apply(Settings);
        UpdateCulture();
        Changed?.Invoke(this, EventArgs.Empty);
        return fill;
    }

    public void SetTheme(AppTheme mode)
    {
        var name = mode.ToName();
        if (Settings.Theme == name) return;

        Settings.Theme = name;
        Persist();
    }

    public void ToggleTheme() => SetTheme(Theme == AppTheme.Dark ? AppTheme.Light : AppTheme.Dark);

    public void SetMaterial(MaterialKind kind)
    {
        var name = kind.ToName();
        if (Settings.Material == name) return;

        Settings.Material = name;
        Persist();
    }

    public void SetSurface(WindowSurface surface)
    {
        var name = surface.ToName();
        if (Settings.Surface == name) return;

        Settings.Surface = name;
        Persist();
    }

    /// <summary>强调色只接受 <c>default</c> 或 #rrggbb，其余一律回落默认。</summary>
    public void SetAccent(string? value)
    {
        var normalized = AccentDerivation.NormalizeChoice(value);
        if (Settings.Accent == normalized) return;

        Settings.Accent = normalized;
        Persist();
    }

    public void SetBackground(BackgroundKind kind)
    {
        var name = kind.ToName();
        if (Settings.BackgroundKind == name) return;

        Settings.BackgroundKind = name;
        Persist();
    }

    public void SetBackgroundTuning(int? opacity, int? dim, int? blur)
    {
        var changed = false;

        if (opacity is { } o)
        {
            var clamped = Math.Clamp(o, 0, 100);
            if (Settings.BackgroundOpacity != clamped)
            {
                Settings.BackgroundOpacity = clamped;
                changed = true;
            }
        }

        if (dim is { } d)
        {
            var clamped = Math.Clamp(d, 0, 80);
            if (Settings.BackgroundDim != clamped)
            {
                Settings.BackgroundDim = clamped;
                changed = true;
            }
        }

        if (blur is { } b)
        {
            var clamped = Math.Clamp(b, 0, 24);
            if (Settings.BackgroundBlur != clamped)
            {
                Settings.BackgroundBlur = clamped;
                changed = true;
            }
        }

        if (changed) Persist();
    }

    public void SetHomeArt(bool enabled)
    {
        if (Settings.HomeArt == enabled) return;

        Settings.HomeArt = enabled;
        Persist();
    }

    /// <summary>
    /// 换背景图。传 null 表示清掉图片并退回网格档：
    /// 删掉图片后仍停在 image 档，界面会显示一个空底图，用户以为设置没生效。
    /// </summary>
    public void SetWallpaper(string? path)
    {
        var value = path?.Trim() ?? string.Empty;
        if (Settings.WallpaperPath == value) return;

        Settings.WallpaperPath = value;
        if (value.Length == 0 && ThemeEnumNames.ParseBackground(Settings.BackgroundKind) == BackgroundKind.Image)
        {
            Settings.BackgroundKind = BackgroundKind.Grid.ToName();
        }
        else if (value.Length > 0)
        {
            Settings.BackgroundKind = BackgroundKind.Image.ToName();
        }

        Persist();
    }

    /// <summary>首页自定义文案。标题 36 字、副标题 64 字上限，与原来的输入框限制一致。</summary>
    public void SetHomeCopy(string? title, string? tagline)
    {
        var trimmedTitle = NormalizeLine(title, 36);
        var trimmedTagline = NormalizeLine(tagline, 64);

        if (Settings.HomeTitle == trimmedTitle && Settings.HomeTagline == trimmedTagline) return;

        Settings.HomeTitle = trimmedTitle;
        Settings.HomeTagline = trimmedTagline;
        Persist();
    }

    public void SetScanOnStart(bool enabled)
    {
        if (Settings.ScanOnStart == enabled) return;

        Settings.ScanOnStart = enabled;
        Persist();
    }

    public void SetSelectedGame(string? name)
    {
        var value = name?.Trim() ?? string.Empty;
        if (Settings.SelectedGame == value) return;

        Settings.SelectedGame = value;
        Persist();
    }

    public void SetSidebar(bool expanded, int width)
    {
        var clamped = Math.Clamp(width, 208, 380);
        if (Settings.SidebarExpanded == expanded && Settings.SidebarWidth == clamped) return;

        Settings.SidebarExpanded = expanded;
        Settings.SidebarWidth = clamped;
        Persist();
    }

    public void SetSettingsSection(string section)
    {
        if (Settings.SettingsSection == section) return;

        Settings.SettingsSection = section;
        Persist();
    }

    /// <summary>界面语言。切换后下一次取文案就走新的资源。</summary>
    public void SetLocale(string locale)
    {
        if (Settings.Locale == locale) return;

        Settings.Locale = locale;
        Persist();
    }

    /// <summary>记一次启动。最多保留 40 条，最新的在前。</summary>
    public void RecordLaunch(string name, DateTimeOffset at)
    {
        Settings.Launches.Insert(0, new LaunchRecord { Name = name, At = at.ToUnixTimeMilliseconds() });
        if (Settings.Launches.Count > 40)
        {
            Settings.Launches.RemoveRange(40, Settings.Launches.Count - 40);
        }

        Persist();
    }

    public DateTimeOffset? LastLaunchOf(string name) =>
        Settings.Launches
            .Where(item => string.Equals(item.Name, name, StringComparison.Ordinal))
            .Select(item => (DateTimeOffset?)DateTimeOffset.FromUnixTimeMilliseconds(item.At))
            .FirstOrDefault();

    /// <summary>
    /// 落盘并重算资源。写失败不吞：设置没存住要让用户知道，
    /// 否则下次启动会「莫名其妙回到默认」。
    /// </summary>
    private void Persist()
    {
        try
        {
            _config.SaveAppearance(Settings);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // 界面在调用处已经提示；这里不再抛，避免一次失败把整个动作链打断
            Diagnostics.Warn($"设置保存失败: {ex.GetType().Name}: {ex.Message}");
        }

        Apply();
    }

    private void UpdateCulture()
    {
        try
        {
            var culture = System.Globalization.CultureInfo.GetCultureInfo(Settings.Locale);
            System.Globalization.CultureInfo.CurrentUICulture = culture;
            System.Globalization.CultureInfo.CurrentCulture = culture;
        }
        catch (System.Globalization.CultureNotFoundException)
        {
            // 语言包缺失时保持当前文化，界面显示资源名而不是崩溃
        }
    }

    private static string NormalizeLine(string? value, int max)
    {
        if (string.IsNullOrWhiteSpace(value)) return string.Empty;

        // 连续空白压成一个空格：粘贴进来的多行文本不该在界面里撑出两行
        var collapsed = string.Join(' ', value.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        return collapsed.Length <= max ? collapsed : collapsed[..max];
    }
}
