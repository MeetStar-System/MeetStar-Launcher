using System.Collections.ObjectModel;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using MeetStar_Launcher.Backend.Models;
using MeetStar_Launcher.Backend.ViewModels;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>
/// 库里的一个条目在界面上的投影：封面、首字母、版本、上次启动时间都在这里算好。
///
/// 为什么不让界面自己算：封面查表、版本读盘、时间格式化都会在列表滚动时反复触发，
/// 放在视图模型里可以只算一次；而且这些值一旦与配置不同步，界面就会出现
/// 「改了名但卡片上还是旧名字」这类问题。
/// </summary>
public sealed class GameItem : ObservableObject
{
    private BitmapImage? _cover;
    private string? _version;
    private DateTimeOffset? _lastLaunch;

    public GameItem(LauncherApp app)
    {
        App = app;
        Initial = app.Name.Trim().Length > 0
            ? app.Name.Trim()[..1].ToUpperInvariant()
            : "?";
    }

    public LauncherApp App { get; }

    public string Name => App.Name;

    public string ExecutablePath => App.ExecutablePath;

    /// <summary>名字取不到首字时的兜底，也给没有封面的卡片当徽标。</summary>
    public string Initial { get; }

    public BitmapImage? Cover
    {
        get => _cover;
        set => SetField(ref _cover, value);
    }

    /// <summary>安装目录声明的版本串（已带 v 前缀）；没有时为 null，卡片不显示版本行。</summary>
    public string? Version
    {
        get => _version;
        set
        {
            if (SetField(ref _version, value)) OnPropertyChanged(nameof(HasVersion));
        }
    }

    public bool HasVersion => !string.IsNullOrEmpty(_version);

    public DateTimeOffset? LastLaunch
    {
        get => _lastLaunch;
        set
        {
            if (SetField(ref _lastLaunch, value)) OnPropertyChanged(nameof(HasLastLaunch));
        }
    }

    public bool HasLastLaunch => _lastLaunch is not null;

    /// <summary>条目内容整体替换（编辑对话框保存后）。封面与版本由库重新算。</summary>
    public void Update(LauncherApp app)
    {
        App.Name = app.Name;
        App.ExecutablePath = app.ExecutablePath;
        App.Arguments = app.Arguments;
        App.WorkingDirectory = app.WorkingDirectory;
        App.IconPath = app.IconPath;
        Raise(nameof(Name), nameof(ExecutablePath));
    }
}

/// <summary>
/// 游戏库：加载、保存、探测、启动的唯一入口。
/// 界面不直接调 ConfigService / ParadoxDetectionService / AppLauncherService，
/// 否则「保存失败」与「启动失败」的提示会各写一遍，且顺序容易错（先改内存后落盘 vs 反过来）。
/// </summary>
public sealed class GameLibrary
{
    private readonly ConfigService _config;
    private readonly AppLauncherService _launcher;
    private readonly ParadoxDetectionService _detection;
    private readonly GameVersionService _versions;
    private readonly SteamArtworkService _artwork;
    private readonly AppearanceService _appearance;

    public GameLibrary(
        ConfigService config,
        AppLauncherService launcher,
        ParadoxDetectionService detection,
        GameVersionService versions,
        SteamArtworkService artwork,
        AppearanceService appearance)
    {
        _config = config;
        _launcher = launcher;
        _detection = detection;
        _versions = versions;
        _artwork = artwork;
        _appearance = appearance;
    }

    public ObservableCollection<GameItem> Items { get; } = [];

    /// <summary>库内容发生变化（增删改、扫描入库）。界面据此刷新空态与计数。</summary>
    public event EventHandler? Changed;

    /// <summary>加载配置并补齐封面、版本、上次启动时间。</summary>
    public void Load()
    {
        Items.Clear();

        foreach (var app in _config.LoadApps())
        {
            var item = CreateItem(app);
            Items.Add(item);
        }

        Changed?.Invoke(this, EventArgs.Empty);
    }

    /// <summary>按名字找条目。名字是唯一键，找不到返回 null。</summary>
    public GameItem? Find(string? name) =>
        string.IsNullOrWhiteSpace(name)
            ? null
            : Items.FirstOrDefault(item => string.Equals(item.Name, name, StringComparison.Ordinal));

    /// <summary>
    /// 保存一个条目：<paramref name="originalName"/> 非空表示编辑已有条目（可能是改名），
    /// 为空表示新增。落盘失败时抛出，由调用方提示。
    /// </summary>
    public GameItem Save(LauncherApp app, string? originalName)
    {
        var existing = Find(originalName ?? app.Name);

        if (existing is not null)
        {
            existing.Update(app);
        }
        else
        {
            existing = CreateItem(app);
            Items.Add(existing);
        }

        Persist();
        Changed?.Invoke(this, EventArgs.Empty);
        return existing;
    }

    /// <summary>按名字移除。只从库里摘掉，不动磁盘上的文件。</summary>
    public bool Remove(string name)
    {
        var item = Find(name);
        if (item is null) return false;

        Items.Remove(item);
        Persist();
        Changed?.Invoke(this, EventArgs.Empty);
        return true;
    }

    /// <summary>
    /// 扫描本机已装的 Paradox 游戏并合并入库：按可执行文件路径去重，只收新的。
    /// 返回新入库的条目列表，空列表表示没有发现新游戏。
    /// </summary>
    public List<GameItem> Scan()
    {
        var known = new HashSet<string>(
            Items.Select(item => item.ExecutablePath).Where(path => path.Length > 0),
            StringComparer.OrdinalIgnoreCase);

        var fresh = new List<GameItem>();
        foreach (var app in _detection.Detect())
        {
            if (!known.Add(app.ExecutablePath)) continue;

            var item = CreateItem(app);
            Items.Add(item);
            fresh.Add(item);
        }

        if (fresh.Count > 0)
        {
            Persist();
            Changed?.Invoke(this, EventArgs.Empty);
        }

        return fresh;
    }

    /// <summary>启动游戏。失败向上抛，由调用方翻译成提示文案。</summary>
    public void Launch(GameItem item)
    {
        _launcher.Launch(item.App);
        _appearance.RecordLaunch(item.Name, DateTimeOffset.Now);
        item.LastLaunch = DateTimeOffset.Now;
    }

    /// <summary>选中游戏的 Steam 库横版背景图；没有时返回 null，界面回退到封面。</summary>
    public BitmapImage? ArtworkFor(GameItem item, string? locale) =>
        _artwork.GetArtwork(item.ExecutablePath, locale);

    /// <summary>
    /// 把条目补齐成可展示状态。版本与封面都是本地静态资源，同步读没问题；
    /// Steam hero 图在 <see cref="ArtworkFor"/> 里按需取，不在批量加载时做。
    /// </summary>
    private GameItem CreateItem(LauncherApp app)
    {
        var item = new GameItem(app)
        {
            Cover = CoverService.For(app.Name),
            LastLaunch = _appearance.LastLaunchOf(app.Name),
        };

        try
        {
            item.Version = GameVersionService.Label(_versions.GetVersion(app.ExecutablePath));
        }
        catch (ArgumentException)
        {
            // 配置里的路径不是绝对路径（手改坏了）：按没有版本处理，条目仍可启动
            item.Version = null;
        }

        return item;
    }

    private void Persist() => _config.SaveApps(Items.Select(item => item.App));
}
