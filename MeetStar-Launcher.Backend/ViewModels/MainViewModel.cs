using System.Collections.ObjectModel;
using System.Globalization;
using System.Net.Http;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using MeetStar_Launcher.Backend.Models;
using MeetStar_Launcher.Backend.Resources;
using MeetStar_Launcher.Backend.Services;
using MeetStar_Launcher.Backend.Theming;

namespace MeetStar_Launcher.Backend.ViewModels;

/// <summary>主区当前显示的内容。三者互斥。</summary>
public enum MainView
{
    /// <summary>首页：居中的字标 + 左下游戏夹 + 右下启动按钮。</summary>
    Home,

    /// <summary>游戏库网格。</summary>
    Library,

    /// <summary>设置页。</summary>
    Settings,
}

/// <summary>
/// 主窗口的视图模型：库、选中项、视图切换、外观、账户入口的唯一协调者。
///
/// 为什么集中在一个类里：这些状态互相牵连（选中游戏决定首页背景与启动按钮；
/// 扫描结果决定空态；主题切换要同时改资源与窗口背板）。拆成多个视图模型后每个都要
/// 订阅其他几个的事件，反而更难追踪「谁改了选中项」。
/// </summary>
public sealed class MainViewModel : ObservableObject, IDisposable
{
    private const int MaxRecentLaunches = 6;

    /// <summary>启动再快也让忙碌态留够时间，否则用户看不到任何反馈。</summary>
    private static readonly TimeSpan MinLaunchFeedback = TimeSpan.FromMilliseconds(420);

    private readonly AppearanceService _appearance;
    private readonly GameLibrary _library;
    private readonly DialogService _dialogs;
    private readonly ToastService _toasts;
    private readonly AccountClient _account;
    private readonly Dispatcher _dispatcher;

    private MainView _view = MainView.Home;
    private GameItem? _selected;
    private string? _launching;
    private bool _scanning;
    private bool _windowActive = true;
    private ImageSource? _backdropImage;
    private ImageSource? _heroArtwork;
    private bool _dismissedHomeSelection;
    private AccountStateDto? _accountState;
    private AccountProfileDto? _accountProfile;
    private string _accountLabel = string.Empty;
    private string _accountTip = string.Empty;
    private bool _accountOpen;

    // ───────────────────────── 头像 ─────────────────────────
    //
    // 地址由 AvatarService 拼、字节由 AvatarService 解码，中间的传输留在这里：
    // 宿主侧没有别处可以复用的 HTTP 客户端（账户子模块的客户端不在宿主可见范围内）。

    /// <summary>请求尺寸取 TitleBar 那个圆的直径；AvatarService 内部再乘 2 抵消高 DPI 的糊边。</summary>
    private const int AvatarRequestSize = 20;

    /// <summary>单张头像上限。40px 的图只有几 KB，超过这个数说明这个地址回的不是头像。</summary>
    private const int MaxAvatarBytes = 2 * 1024 * 1024;

    /// <summary>缓存条目上限。正常情况只有一个账户，超出说明登录过很多次，整体丢弃重来。</summary>
    private const int MaxAvatarCacheEntries = 16;

    /// <summary>每次登录新建 HttpClient 会耗尽套接字，全生命周期共用一个。</summary>
    private static readonly HttpClient AvatarHttp = new() { Timeout = TimeSpan.FromSeconds(8) };

    /// <summary>
    /// 邮箱 → 头像（null 表示该邮箱确定没有头像，命中后不再发请求）。
    /// 只在 UI 线程读写：写入经过 <see cref="PostAvatarResultAsync"/> 的 Dispatcher 切换，
    /// 读取发生在界面驱动的刷新链上，两边不会同时碰到同一个字典。
    /// </summary>
    private readonly Dictionary<string, ImageSource?> _avatarCache = new(StringComparer.Ordinal);

    private ImageSource? _accountAvatar;

    /// <summary>递增的请求序号：换账户后旧请求的结果据此作废，不让旧头像盖住新状态。</summary>
    private int _avatarTicket;

    public MainViewModel(
        AppearanceService appearance,
        GameLibrary library,
        DialogService dialogs,
        ToastService toasts,
        AccountClient account,
        ConfigService config,
        Dispatcher dispatcher)
    {
        _appearance = appearance;
        _library = library;
        _dialogs = dialogs;
        _toasts = toasts;
        _account = account;
        _dispatcher = dispatcher;

        ConfigPath = config.ConfigFilePathForDisplay();
        Games = library.Items;

        _library.Changed += (_, _) => OnLibraryChanged();
        _appearance.Changed += (_, _) => OnAppearanceChanged();

        GoHomeCommand = new RelayCommand(GoHome);
        ShowLibraryCommand = new RelayCommand(() => View = MainView.Library);
        ShowSettingsCommand = new RelayCommand(() => View = MainView.Settings);
        AddGameCommand = new RelayCommand(AddGame);
        EditSelectedCommand = new RelayCommand(EditSelected, () => Selected is not null);
        RemoveSelectedCommand = new RelayCommand(RemoveSelected, () => Selected is not null);
        LaunchSelectedCommand = new RelayCommand(LaunchSelected, () => Selected is not null && Launching is null);
        ScanCommand = new AsyncRelayCommand(() => ScanAsync(true), () => !_scanning);
        OpenConfigFolderCommand = new RelayCommand(OpenConfigFolder);
        DismissToastCommand = new RelayCommand<ToastItem>(item => _toasts.Dismiss(item));
        ToggleThemeCommand = new RelayCommand(ToggleTheme);
        ToggleAccountCommand = new RelayCommand(() => IsAccountOpen = !IsAccountOpen);
    }

    // ───────────────────────── 集合与子视图 ─────────────────────────

    public ObservableCollection<GameItem> Games { get; }

    public ObservableCollection<ToastItem> Toasts => _toasts.Items;

    /// <summary>首页游戏夹里展开的那一小排（最多 8 张），不含「更多」占位。</summary>
    public ObservableCollection<GameItem> FolderCards { get; } = [];

    /// <summary>最近启动（最多 6 条），详情页与首页都用。</summary>
    public ObservableCollection<LaunchEntry> RecentLaunches { get; } = [];

    /// <summary>
    /// 选中游戏的启动记录（最多 5 条，最新的在前）。旧前端 GameDetail 的历史时间线：
    /// 绝对时间做主键，相对时间放右侧对照。
    /// </summary>
    public ObservableCollection<LaunchStamp> SelectedHistory { get; } = [];

    /// <summary>最近启动过的其它游戏（最多 4 款），点一下切过去。与旧前端的 recent 区一致。</summary>
    public ObservableCollection<LaunchEntry> RecentOtherGames { get; } = [];

    // ───────────────────────── 视图状态 ─────────────────────────

    public MainView View
    {
        get => _view;
        private set
        {
            if (!SetField(ref _view, value)) return;
            Raise(nameof(IsHome), nameof(IsLibrary), nameof(IsSettings), nameof(IsBackdropActive));
        }
    }

    public bool IsHome => _view == MainView.Home;

    public bool IsLibrary => _view == MainView.Library;

    public bool IsSettings => _view == MainView.Settings;

    public GameItem? Selected
    {
        get => _selected;
        private set
        {
            if (!SetField(ref _selected, value)) return;

            OnSelectedChanged();
        }
    }

    /// <summary>正在启动的游戏名。侧栏行与首页启动键据此进入忙碌态并忽略重复点击。</summary>
    public string? Launching
    {
        get => _launching;
        private set
        {
            if (!SetField(ref _launching, value)) return;

            Raise(nameof(IsLaunching), nameof(LaunchLabel), nameof(LaunchGlyph),
                nameof(HasSelectedAndNotLaunching));
            (LaunchSelectedCommand as RelayCommand)?.RaiseCanExecuteChanged();
        }
    }

    public bool IsLaunching => _launching is not null;

    public bool Scanning
    {
        get => _scanning;
        private set
        {
            if (!SetField(ref _scanning, value)) return;

            Raise(nameof(ScanLabel), nameof(ScanGlyph), nameof(CanScan));
            (ScanCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        }
    }

    public bool CanScan => !_scanning;

    /// <summary>窗口是否在前台。失焦时标题栏、侧栏与主视觉退半档。</summary>
    public bool WindowActive
    {
        get => _windowActive;
        set => SetField(ref _windowActive, value);
    }

    // ───────────────────────── 外观 ─────────────────────────

    public AppearanceSettings Settings => _appearance.Settings;

    public AppTheme Theme => _appearance.Theme;

    public MaterialKind Material => _appearance.Material;

    public WindowSurface Surface => _appearance.Surface;

    public bool IsDark => _appearance.Theme == AppTheme.Dark;

    public string ThemeGlyph => IsDark ? "sun-filled" : "moon-filled";

    public string ThemeTooltip => IsDark ? Strings.Titlebar_LightTheme : Strings.Titlebar_DarkTheme;

    /// <summary>分段控件的选中索引。用索引而不是枚举：ListBox 的 SelectedIndex 是 int。</summary>
    public int ThemeIndex
    {
        get => IsDark ? 1 : 0;
        set
        {
            var target = value == 1 ? AppTheme.Dark : AppTheme.Light;
            if (target == _appearance.Theme) return;

            _appearance.SetTheme(target);
        }
    }

    public int SurfaceIndex
    {
        get => _appearance.Surface == WindowSurface.Opaque ? 1 : 0;
        set
        {
            var target = value == 1 ? WindowSurface.Opaque : WindowSurface.Transparent;
            if (target == _appearance.Surface) return;

            _appearance.SetSurface(target);
            Raise(nameof(SurfaceIndex));
        }
    }

    public int MaterialIndex
    {
        get => _appearance.Material switch
        {
            MaterialKind.Frosted => 1,
            MaterialKind.Solid => 2,
            _ => 0,
        };
        set
        {
            var target = value switch
            {
                1 => MaterialKind.Frosted,
                2 => MaterialKind.Solid,
                _ => MaterialKind.Acrylic,
            };

            if (target == _appearance.Material) return;

            _appearance.SetMaterial(target);
            Raise(nameof(MaterialIndex));
        }
    }

    public int BackgroundIndex
    {
        get => _appearance.Background switch
        {
            BackgroundKind.None => 0,
            BackgroundKind.Image => 2,
            _ => 1,
        };
        set
        {
            var target = value switch
            {
                0 => BackgroundKind.None,
                2 => BackgroundKind.Image,
                _ => BackgroundKind.Grid,
            };

            if (target == _appearance.Background) return;

            _appearance.SetBackground(target);
            Raise(nameof(BackgroundIndex));
        }
    }

    public bool IsFilledThemeGlyph => true;

    /// <summary>首页标题：留空时用语言包默认值，随界面语言切换。</summary>
    public string HomeTitle =>
        string.IsNullOrWhiteSpace(Settings.HomeTitle) ? Strings.Home_Title : Settings.HomeTitle;

    /// <summary>首页副标题，同上。</summary>
    public string HomeTagline =>
        string.IsNullOrWhiteSpace(Settings.HomeTagline) ? Strings.Home_Tagline : Settings.HomeTagline;

    /// <summary>首页当前铺的那张图（自定义壁纸 / Steam hero / 封面回退）。</summary>
    public ImageSource? BackdropImage
    {
        get => _backdropImage;
        private set
        {
            if (SetField(ref _backdropImage, value)) Raise(nameof(HasBackdrop), nameof(IsBackdropActive));
        }
    }

    public bool HasBackdrop => _backdropImage is not null;

    /// <summary>首页有底图时，主区文字换成白色并加暗边。</summary>
    public bool IsBackdropActive => HasBackdrop && IsHome;

    public double BackdropDim => Settings.BackgroundDim / 100d;

    public double BackdropBlur => Settings.BackgroundBlur;

    public bool IsCoverFallbackBackdrop { get; private set; }

    // ───────────────────────── 文案与图标 ─────────────────────────

    public string Title => Strings.Home_Title;

    public string LaunchLabel => IsLaunching ? Strings.Home_Launching : Strings.Home_Launch;

    public string LaunchGlyph => IsLaunching ? "refresh" : "player-play-filled";

    public string LaunchKeyHint => "Enter";

    public string ScanLabel => _scanning ? Strings.Collection_Scanning : Strings.Collection_Scan;

    public string ScanGlyph => "refresh";

    /// <summary>游戏库「添加游戏」按钮的文字，与编辑器标题同源。</summary>
    public string AddGameLabel => Strings.Editor_AddTitle;

    public string GameCountLabel => Strings.Collection_Count(Games.Count);
    public string ConfigPath { get; }

    public string AppVersion => $"v{typeof(MainViewModel).Assembly.GetName().Version?.ToString(3) ?? "0.0.0"}";

    public bool HasGames => Games.Count > 0;

    public bool IsLibraryEmpty => Games.Count == 0;

    /// <summary>游戏夹里还有更多没摊开的牌。</summary>
    public int FolderRest => Math.Max(0, Games.Count - FolderCards.Count);

    public bool HasFolderRest => FolderRest > 0;

    public string FolderRestLabel => Format(Strings.Home_Folder_More);

    public string SelectedExecutableName =>
        Selected is null ? string.Empty : Path.GetFileName(Selected.ExecutablePath);

    public string SelectedWorkdir =>
        Selected?.App.WorkingDirectory is { Length: > 0 } dir
            ? dir
            : Selected is null
                ? string.Empty
                : Path.GetDirectoryName(Selected.ExecutablePath) ?? string.Empty;

    public string SelectedArguments =>
        Selected?.App.Arguments is { Length: > 0 } args ? args : Strings.Detail_NotSet;

    public bool HasSelectedArguments => Selected?.App.Arguments is { Length: > 0 };

    public string SelectedLastLaunch =>
        Selected?.LastLaunch is { } at ? FormatRelative(at) : Strings.Detail_NeverLaunched;

    public string SelectedVersion => Selected?.Version ?? Strings.Detail_NotSet;

    public bool HasSelectedVersion => Selected?.Version is not null;

    // ───────────────────────── 详情卡（旧前端 GameDetail 的投影） ─────────────────────────

    public string SelectedName => Selected?.Name ?? string.Empty;

    public string SelectedInitial => Selected?.Initial ?? string.Empty;

    public BitmapImage? SelectedCover => Selected?.Cover;

    public bool SelectedHasCover => Selected?.Cover is not null;

    public string SelectedExecutablePath => Selected?.ExecutablePath ?? string.Empty;

    /// <summary>exe 所在目录；没有配置工作目录时 kv 表与 hero 副标共用这一个值。</summary>
    public string SelectedDirectory =>
        Selected?.App.WorkingDirectory is { Length: > 0 } dir
            ? dir
            : Selected is null
                ? string.Empty
                : Path.GetDirectoryName(Selected.ExecutablePath) ?? string.Empty;

    /// <summary>hero 启动键的悬浮提示：启动哪一款，与旧前端 home.launchNamed 一致。</summary>
    public string LaunchSelectedTip =>
        Selected is null ? string.Empty : Strings.Home_LaunchNamed(Selected.Name);

    /// <summary>首页字标与游戏夹在「没有选中游戏」时显示；详情卡吃掉相反状态。</summary>
    public bool HasSelected => Selected is not null;

    public bool HasGamesAndNoSelected => Games.Count > 0 && Selected is null;

    public bool HasSelectedAndNotLaunching => Selected is not null && Launching is null;

    // ───────────────────────── 账户 ─────────────────────────

    public bool IsAccountAvailable => _account.IsAvailable;

    public string AccountLabel
    {
        get => _accountLabel;
        private set => SetField(ref _accountLabel, value);
    }

    public string AccountTip
    {
        get => _accountTip;
        private set => SetField(ref _accountTip, value);
    }

    public bool IsAccountOpen
    {
        get => _accountOpen;
        set => SetField(ref _accountOpen, value);
    }

    public bool IsSignedIn => _accountState?.SignedIn == true;

    public AccountStateDto? AccountState => _accountState;

    public AccountProfileDto? AccountProfile => _accountProfile;

    /// <summary>头像图片来源；邮箱为空或模块缺席时返回 null，界面回退到首字母/图标。</summary>
    public ImageSource? AccountAvatar => _accountAvatar;

    /// <summary>首字母兜底：只认昵称，未登录时为空（界面用用户图标）。</summary>
    public string AccountInitial =>
        IsSignedIn && _accountProfile?.DisplayName is { Length: > 0 } name
            ? name.Trim()[..1].ToUpperInvariant()
            : string.Empty;

    public string AccountEmail => _accountProfile?.Email ?? _accountState?.RememberedEmail ?? string.Empty;

    // ───────────────────────── 命令 ─────────────────────────

    public ICommand GoHomeCommand { get; }

    public ICommand ShowLibraryCommand { get; }

    public ICommand ShowSettingsCommand { get; }

    public ICommand AddGameCommand { get; }

    public ICommand EditSelectedCommand { get; }

    public ICommand RemoveSelectedCommand { get; }

    public ICommand LaunchSelectedCommand { get; }

    public ICommand ScanCommand { get; }

    public ICommand OpenConfigFolderCommand { get; }

    public ICommand DismissToastCommand { get; }

    public ICommand ToggleThemeCommand { get; }

    public ICommand ToggleAccountCommand { get; }

    // ───────────────────────── 初始化 ─────────────────────────

    /// <summary>窗口加载后调用一次：载入库、恢复选中、恢复账户、按需静默扫描。</summary>
    public async Task InitializeAsync()
    {
        try
        {
            _library.Load();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException
                                       or System.Text.Json.JsonException)
        {
            _toasts.Notify($"{Strings.Error_ActionFailed}: {ex.Message}", dismissible: true);
        }

        RestoreSelection();
        await InitializeAccountAsync();

        if (Settings.ScanOnStart) _ = ScanAsync(false);
    }

    private void RestoreSelection()
    {
        var remembered = Settings.SelectedGame;
        if (string.IsNullOrWhiteSpace(remembered)) return;

        var item = _library.Find(remembered);
        if (item is null)
        {
            // 配置里已经没有这款游戏：清掉记忆，别让下次启动还找它
            _appearance.SetSelectedGame(null);
            return;
        }

        Select(item);
    }

    /// <summary>
    /// 启动时的账户恢复：模块缺席 → 标记不可用；有存档 → 静默续期；
    /// 失败一律不打断主界面加载。
    /// </summary>
    private async Task InitializeAccountAsync()
    {
        if (!_account.IsAvailable)
        {
            AccountLabel = Strings.Titlebar_Unavailable;
            AccountTip = Strings.Titlebar_AccountUnavailable;
            Raise(nameof(IsAccountAvailable));
            return;
        }

        try
        {
            _accountState = await _account.InvokeAsync("account.restore", AccountJsonContext.Default.AccountStateDto)
                            ?? await _account.InvokeAsync("account.state", AccountJsonContext.Default.AccountStateDto);
        }
        catch (AccountFault fault) when (fault.IsUnavailable)
        {
            AccountLabel = Strings.Titlebar_Unavailable;
            Raise(nameof(IsAccountAvailable));
            return;
        }
        catch (AccountFault fault)
        {
            Diagnostics.Warn($"恢复登录状态失败: {fault.Code} {fault.Message}");
        }

        await RefreshAccountPresentationAsync();
    }

    private async Task RefreshAccountPresentationAsync()
    {
        if (_accountState?.SignedIn == true)
        {
            try
            {
                _accountProfile = await _account.InvokeAsync(
                    "account.profile", AccountJsonContext.Default.AccountProfileDto);
            }
            catch (AccountFault fault)
            {
                Diagnostics.Warn($"读取账户资料失败: {fault.Code} {fault.Message}");
            }

            // 登录后按钮只留头像：昵称退到 tooltip，邮箱不出现在任何可见位置
            AccountLabel = _accountProfile?.DisplayName is { Length: > 0 } name
                ? name
                : Strings.Titlebar_SignedIn;
            AccountTip = AccountLabel;
        }
        else
        {
            _accountProfile = null;
            AccountLabel = IsAccountAvailable ? Strings.Titlebar_SignIn : Strings.Titlebar_Unavailable;
            AccountTip = IsAccountAvailable ? Strings.Titlebar_Account : Strings.Titlebar_AccountUnavailable;
        }
        Raise(nameof(IsSignedIn), nameof(AccountState), nameof(AccountProfile),
            nameof(AccountInitial), nameof(AccountEmail));

        // 头像挂在这条刷新链上：账户资料刚变，头像必须跟着同一份 email 走。
        // 不 await：头像是网络请求，最长要等 8 秒超时；登录按钮的可用性不能陪着等。
        _ = LoadAccountAvatarSafelyAsync();
    }

    /// <summary>
    /// 丢弃的任务不会有人 await，逃出来的异常也就没人接：这里兜住并记日志。
    /// 已知的传输失败在 <see cref="RefreshAccountAvatarAsync"/> 里各自处理过，
    /// 这条兜底的用途只剩程序缺陷，所以不静默丢。
    /// </summary>
    private async Task LoadAccountAvatarSafelyAsync()
    {
        try
        {
            await RefreshAccountAvatarAsync();
        }
        catch (Exception ex) when (ex is not OutOfMemoryException)
        {
            Diagnostics.Error("账户头像加载流程失败", ex);
        }
    }

    /// <summary>
    /// 按当前登录态取头像。只在 <see cref="RefreshAccountPresentationAsync"/> 里被调用，
    /// 不提供别的入口，避免出现第二条刷新链。
    ///
    /// 降级顺序：有图 → 首字母 → 用户图标，本方法只负责第一档，拿不到就置 null 交给界面。
    /// </summary>
    private async Task RefreshAccountAvatarAsync()
    {
        // 每轮刷新都换序号：登出再登录（邮箱可能还是同一个）时，在途的旧请求也要作废
        var ticket = ++_avatarTicket;

        var email = IsSignedIn ? AccountEmail : null;
        var uri = AvatarService.Resolve(email, AvatarRequestSize);
        var key = (email ?? string.Empty).Trim().ToLowerInvariant();

        if (uri is null)
        {
            // 未登录、邮箱为空、打码邮箱、模块不可用时都走到这里。
            // 登出要连缓存一起清：下次登录的可能是另一个账户
            if (!IsSignedIn) _avatarCache.Clear();
            ApplyAvatar(null);
            return;
        }

        if (_avatarCache.TryGetValue(key, out var cached))
        {
            ApplyAvatar(cached);
            return;
        }

        // 新头像到手前先清掉旧的：否则上一个账户的图会挂在当前账户的昵称旁边
        ApplyAvatar(null);

        ImageSource? image = null;
        var definitive = false;
        try
        {
            image = await DownloadAvatarAsync(uri).ConfigureAwait(false);
            // 拿到响应就有结论了：要么有图，要么这个邮箱确实没有头像
            definitive = true;
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException
                                       or IOException or InvalidOperationException)
        {
            // 网络不可达、超时、DNS 失败：这次放弃，界面回落到首字母。
            // 不写缓存：网络失败是暂时的，下次账户刷新还有机会取到图
            Diagnostics.Warn($"加载账户头像失败: {ex.GetType().Name}: {ex.Message}");
        }

        await PostAvatarResultAsync(ticket, key, image, definitive);
    }

    /// <summary>
    /// 取图并解码。返回 null 表示这个地址确实没有头像（HTTP 非成功码）或响应不是图片；
    /// 传输层失败直接抛出，由调用方区分「没有头像」与「这次没取到」。
    /// 解码交回 <see cref="AvatarService.TryDecodeImage"/>，它返回已冻结的位图，可跨线程使用。
    /// </summary>
    private static async Task<ImageSource?> DownloadAvatarAsync(Uri uri)
    {
        using var response = await AvatarHttp
            .GetAsync(uri, HttpCompletionOption.ResponseHeadersRead)
            .ConfigureAwait(false);

        // d=404 的常态分支：没有头像的邮箱每次都走这里
        if (!response.IsSuccessStatusCode) return null;

        // 先看声明长度再收正文：不受控的地址回一个几百 MB 的响应会把界面拖住
        if (response.Content.Headers.ContentLength is long declared && declared > MaxAvatarBytes) return null;

        var bytes = await response.Content.ReadAsByteArrayAsync().ConfigureAwait(false);
        if (bytes.Length is 0 or > MaxAvatarBytes) return null;

        return AvatarService.TryDecodeImage(bytes);
    }

    /// <summary>
    /// 解码与下载都在线程池上完成，改状态与发通知必须回到 UI 线程：
    /// 「AccountAvatar」的订阅方是标题栏的绑定，跨线程赋值会撞 WPF 的线程校验。
    /// </summary>
    private async Task PostAvatarResultAsync(int ticket, string key, ImageSource? image, bool definitive)
    {
        if (_dispatcher.CheckAccess())
        {
            ApplyAvatarResult(ticket, key, image, definitive);
            return;
        }

        try
        {
            // DispatcherOperation 的 .Task 是标准 Task：这里要的是「等它执行完」，
            // 结果本身没有返回值，成功与否都只影响头像这一档
            await _dispatcher.InvokeAsync(() => ApplyAvatarResult(ticket, key, image, definitive))
                .Task.ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is OperationCanceledException or InvalidOperationException)
        {
            // 窗口已关闭：Dispatcher 停止接收时排队项被作废（await 抛 TaskCanceledException，
            // 它是 OperationCanceledException 的子类）；关闭后再调用则直接抛 InvalidOperationException。
            // 两种情况下界面都不存在了
            Diagnostics.Info($"头像结果未送达界面，Dispatcher 已停止: {ex.GetType().Name}");
        }
    }

    private void ApplyAvatarResult(int ticket, string key, ImageSource? image, bool definitive)
    {
        // 序号对不上说明中途换过账户，这份结果已经过期
        if (ticket != _avatarTicket) return;

        if (definitive && key.Length > 0)
        {
            // 条目数按登录过的账户数增长，到上限就整体丢弃重来
            if (_avatarCache.Count >= MaxAvatarCacheEntries) _avatarCache.Clear();
            _avatarCache[key] = image;
        }

        ApplyAvatar(image);
    }

    private void ApplyAvatar(ImageSource? image)
    {
        if (ReferenceEquals(_accountAvatar, image)) return;

        _accountAvatar = image;
        Raise(nameof(AccountAvatar));
    }

    // ───────────────────────── 视图切换 ─────────────────────────

    /// <summary>
    /// 回首页。已经在首页且有选中游戏时再点一次，清掉选中回到空白主页——
    /// 否则「首页」这一项在选中状态下点了没有任何反馈。
    /// </summary>
    private void GoHome()
    {
        if (View == MainView.Home && Selected is not null && !_dismissedHomeSelection)
        {
            _dismissedHomeSelection = true;
            Selected = null;
            _appearance.SetSelectedGame(null);
            RefreshBackdrop();
            return;
        }

        _dismissedHomeSelection = false;
        View = MainView.Home;
    }

    /// <summary>选中一款游戏：切回首页并换背景。名字是唯一键。</summary>
    public void Select(GameItem item)
    {
        _dismissedHomeSelection = false;
        Selected = item;
        View = MainView.Home;
    }

    public void SelectByName(string name)
    {
        var item = _library.Find(name);
        if (item is not null) Select(item);
    }

    private void OnSelectedChanged()
    {
        _appearance.SetSelectedGame(Selected?.Name);
        RefreshBackdrop();
        RefreshFolderCards();
        RefreshRecentLaunches();

        Raise(nameof(SelectedExecutableName), nameof(SelectedWorkdir), nameof(SelectedArguments),
            nameof(HasSelectedArguments), nameof(SelectedLastLaunch), nameof(SelectedVersion),
            nameof(HasSelectedVersion), nameof(SelectedName), nameof(SelectedInitial),
            nameof(SelectedCover), nameof(SelectedHasCover), nameof(SelectedExecutablePath),
            nameof(SelectedDirectory), nameof(LaunchSelectedTip), nameof(SelectedLaunchCountLabel),
            nameof(HasSelected), nameof(HasGamesAndNoSelected), nameof(HasSelectedAndNotLaunching));

        (EditSelectedCommand as RelayCommand)?.RaiseCanExecuteChanged();
        (RemoveSelectedCommand as RelayCommand)?.RaiseCanExecuteChanged();
        (LaunchSelectedCommand as RelayCommand)?.RaiseCanExecuteChanged();
    }

    /// <summary>
    /// 换首页背景。优先级：自定义壁纸 → Steam 横版库图 → 竖版封面。
    /// 竖版封面裁切后是一张放大的卡牌，所以回退档固定加模糊与更重的遮罩。
    /// </summary>
    private void RefreshBackdrop()
    {
        IsCoverFallbackBackdrop = false;

        if (Selected is null || !IsHome)
        {
            BackdropImage = null;
            return;
        }

        var artwork = Settings.HomeArt ? _library.ArtworkFor(Selected, Settings.Locale) : null;
        _heroArtwork = artwork;
        if (artwork is not null)
        {
            BackdropImage = artwork;
            Raise(nameof(BackdropDim), nameof(BackdropBlur));
            return;
        }

        var cover = Selected.Cover;
        if (cover is not null)
        {
            IsCoverFallbackBackdrop = true;
            BackdropImage = cover;
            Raise(nameof(BackdropDim), nameof(BackdropBlur));
            return;
        }

        BackdropImage = null;
    }

    /// <summary>首页游戏夹：最多 8 张，当前选中的排在最后（牌堆最后一张画在最上层）。</summary>
    private void RefreshFolderCards()
    {
        FolderCards.Clear();

        var ordered = Games.ToList();
        if (Selected is not null)
        {
            ordered.Remove(Selected);
            ordered = [.. ordered.Take(7), Selected];
        }

        foreach (var item in ordered.Take(8)) FolderCards.Add(item);
        Raise(nameof(FolderRest), nameof(HasFolderRest));
    }

    /// <summary>最近启动：按库里的条目对齐，配置里已删掉的记录不显示。</summary>
    private void RefreshRecentLaunches()
    {
        RecentLaunches.Clear();
        SelectedHistory.Clear();
        RecentOtherGames.Clear();

        var selectedName = Selected?.Name;
        var otherSeen = 0;

        foreach (var record in Settings.Launches.OrderByDescending(item => item.At).Take(MaxRecentLaunches))
        {
            var game = _library.Find(record.Name);
            if (game is null) continue;

            RecentLaunches.Add(new LaunchEntry(
                game,
                FormatRelative(DateTimeOffset.FromUnixTimeMilliseconds(record.At)),
                FormatAbsolute(DateTimeOffset.FromUnixTimeMilliseconds(record.At))));
        }

        // 详情卡的两块列表：选中游戏的完整时间线 + 其它游戏的快捷切换
        foreach (var record in Settings.Launches.OrderByDescending(item => item.At))
        {
            var at = DateTimeOffset.FromUnixTimeMilliseconds(record.At);

            if (selectedName is not null
                && string.Equals(record.Name, selectedName, StringComparison.Ordinal))
            {
                if (SelectedHistory.Count < 5) SelectedHistory.Add(new LaunchStamp(at, FormatAbsolute(at), FormatRelative(at)));
                continue;
            }

            if (selectedName is not null && otherSeen < 4 && _library.Find(record.Name) is { } other)
            {
                // 同一款游戏连续启动多次只占一个坑：详情卡要的是「最近玩过的别的游戏」
                if (RecentOtherGames.Any(entry => entry.Name == other.Name)) continue;

                RecentOtherGames.Add(new LaunchEntry(
                    other,
                    FormatRelative(at),
                    FormatAbsolute(at)));
                otherSeen++;
            }
        }

        Raise(nameof(HasRecentLaunches), nameof(HasSelectedHistory),
            nameof(HasRecentOtherGames), nameof(SelectedLaunchCountLabel));
    }

    public bool HasRecentLaunches => RecentLaunches.Count > 0;

    public bool HasSelectedHistory => SelectedHistory.Count > 0;

    public bool HasRecentOtherGames => RecentOtherGames.Count > 0;

    /// <summary>选中游戏的累计启动次数（全部历史，非截断后的 5 条）。</summary>
    public string SelectedLaunchCountLabel =>
        Selected is null
            ? string.Empty
            : Strings.Detail_Times(Settings.Launches.Count(item =>
                string.Equals(item.Name, Selected.Name, StringComparison.Ordinal)));

    // ───────────────────────── 库操作 ─────────────────────────

    private void OnLibraryChanged()
    {
        RefreshFolderCards();
        RefreshRecentLaunches();
        Raise(nameof(HasGames), nameof(IsLibraryEmpty), nameof(GameCountLabel),
            nameof(HasGamesAndNoSelected));

        // 选中的游戏被别人删掉（或扫描时库被替换）时清掉选中，避免主区停在一个不存在的条目上
        if (Selected is not null && !Games.Contains(Selected))
        {
            Selected = null;
            RefreshBackdrop();
        }
    }

    private void OnAppearanceChanged()
    {
        Raise(nameof(Theme), nameof(Material), nameof(Surface), nameof(IsDark), nameof(ThemeGlyph),
            nameof(ThemeTooltip), nameof(ThemeIndex), nameof(SurfaceIndex), nameof(MaterialIndex),
            nameof(BackgroundIndex), nameof(HomeTitle), nameof(HomeTagline),
            nameof(BackdropDim), nameof(BackdropBlur), nameof(Settings));

        // 界面语言或首页背景开关变化后，背景与文案都可能要重取
        RefreshBackdrop();
    }

    private void AddGame() => EditRequested?.Invoke(this, new EditRequestEventArgs(null));

    private void EditSelected()
    {
        if (Selected is not null) EditRequested?.Invoke(this, new EditRequestEventArgs(Selected));
    }

    /// <summary>提示界面打开编辑对话框。由视图订阅，视图模型不持有窗口。</summary>
    public event EventHandler<EditRequestEventArgs>? EditRequested;

    private void RemoveSelected()
    {
        if (Selected is null) return;
        DeleteRequested?.Invoke(this, new EditRequestEventArgs(Selected));
    }

    /// <summary>提示界面打开删除确认。与编辑分开：删除要二次确认，编辑不用。</summary>
    public event EventHandler<EditRequestEventArgs>? DeleteRequested;

    /// <summary>
    /// 请求对某个条目做删除确认。编辑对话框里的「移除」用它：
    /// 那条路径已经在一个对话框里，再弹一个对话框就得先把当前这个关掉。
    /// </summary>
    public void RequestDeleteFor(GameItem item) => DeleteRequested?.Invoke(this, new EditRequestEventArgs(item));

    /// <summary>编辑对话框保存后由视图回调。</summary>
    public void CommitEdit(LauncherApp app, string? originalName)
    {
        try
        {
            var item = _library.Save(app, originalName);
            Select(item);
            _toasts.Notify(Strings.Toast_Saved);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _toasts.Notify($"{Strings.Error_ActionFailed}: {ex.Message}", dismissible: true);
        }
    }

    /// <summary>确认删除。</summary>
    public void CommitDelete(string name)
    {
        try
        {
            if (_library.Remove(name))
            {
                _toasts.Notify(Strings.Toast_Removed);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _toasts.Notify($"{Strings.Error_ActionFailed}: {ex.Message}", dismissible: true);
        }
    }

    /// <summary>扫描并在有新条目时提示。静默扫描（启动时）不播报「没有发现」。</summary>
    private async Task ScanAsync(bool notifyWhenNone)
    {
        if (_scanning) return;

        Scanning = true;
        try
        {
            var fresh = await Task.Run(_library.Scan);

            if (fresh.Count == 0)
            {
                if (notifyWhenNone) _toasts.Notify(Strings.Toast_NoNewGames);
                return;
            }

            _toasts.Notify(fresh.Count == 1
                ? Strings.Toast_ImportedOne(fresh[0].Name)
                : Strings.Toast_ImportedMany(fresh.Count));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _toasts.Notify($"{Strings.Error_ActionFailed}: {ex.Message}", dismissible: true);
        }
        finally
        {
            Scanning = false;
        }
    }

    private void LaunchSelected()
    {
        if (Selected is not null) _ = LaunchAsync(Selected);
    }

    /// <summary>
    /// 启动。忙碌态至少持续 <see cref="MinLaunchFeedback"/>，否则启动太快时用户看不到任何反馈。
    /// 失败按错误类型给不同文案：可执行文件不存在是最常见的一种。
    /// </summary>
    public async Task LaunchAsync(GameItem item)
    {
        if (Launching is not null) return;

        Launching = item.Name;
        var startedAt = DateTimeOffset.Now;
        try
        {
            await Task.Run(() => _library.Launch(item));

            var elapsed = DateTimeOffset.Now - startedAt;
            if (elapsed < MinLaunchFeedback)
            {
                await Task.Delay(MinLaunchFeedback - elapsed);
            }
        }
        catch (FileNotFoundException)
        {
            _toasts.Notify(Strings.Error_ExecutableNotFound, dismissible: true);
        }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception
                                       or IOException or InvalidOperationException
                                       or UnauthorizedAccessException)
        {
            _toasts.Notify($"{Strings.Error_ActionFailed}: {ex.Message}", dismissible: true);
        }
        finally
        {
            Launching = null;
            NodeSelectedLastLaunch();
            // 启动会写记录：详情卡的历史与「最近玩过」要跟着走
            RefreshRecentLaunches();
        }
    }

    private void NodeSelectedLastLaunch() =>
        Raise(nameof(SelectedLastLaunch));

    private void OpenConfigFolder()
    {
        try
        {
            System.Diagnostics.Process.Start("explorer.exe", $"/select,\"{ConfigPath}\"");
        }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception
                                       or InvalidOperationException or IOException)
        {
            _toasts.Notify($"{Strings.Error_ActionFailed}: {ex.Message}", dismissible: true);
        }
    }

    // ───────────────────────── 外观操作（供设置页调用）─────────────────────────

    public void ToggleTheme() =>
        _appearance.SetTheme(IsDark ? AppTheme.Light : AppTheme.Dark);

    public void SetTheme(AppTheme mode) => _appearance.SetTheme(mode);

    public void SetMaterial(MaterialKind kind) => _appearance.SetMaterial(kind);

    public void SetSurface(WindowSurface surface) => _appearance.SetSurface(surface);

    public void SetAccent(string? choice) => _appearance.SetAccent(choice);

    public void SetBackgroundKind(BackgroundKind kind) => _appearance.SetBackground(kind);

    public void SetBackgroundTuning(int? opacity = null, int? dim = null, int? blur = null) =>
        _appearance.SetBackgroundTuning(opacity, dim, blur);

    public void SetHomeArt(bool enabled) => _appearance.SetHomeArt(enabled);

    public void SetHomeCopy(string? title, string? tagline) => _appearance.SetHomeCopy(title, tagline);

    /// <summary>换背景图。null 表示清掉图片并退回网格档。</summary>
    public void SetWallpaper(string? path) => _appearance.SetWallpaper(path);

    public void SetScanOnStart(bool enabled) => _appearance.SetScanOnStart(enabled);

    public void SetSettingsSection(string section) => _appearance.SetSettingsSection(section);

    public void SetLocale(string locale) => _appearance.SetLocale(locale);

    /// <summary>选一张背景图。路径存在设置里，窗口重绘时按路径重新解码。</summary>
    public string? PickWallpaper() => _dialogs.PickWallpaper(Application.Current.MainWindow);

    public string? PickExecutable() => _dialogs.PickExecutable(Application.Current.MainWindow);

    public string? PickFolder() => _dialogs.PickFolder(Application.Current.MainWindow);

    public string? PickIcon() => _dialogs.PickImage(Application.Current.MainWindow);

    public void Notify(string message, bool dismissible = false) => _toasts.Notify(message, dismissible);

    // ───────────────────────── 账户操作（供账户面板调用）─────────────────────────

    public async Task SignInAsync(string email, string password, bool remember)
    {
        _accountState = await _account.InvokeAsync(
            "account.signIn", AccountJsonContext.Default.AccountStateDto,
            new { email, password, remember });

        await RefreshAccountPresentationAsync();
        _toasts.Notify(Strings.Account_Notice_SignedIn);
    }

    public async Task SignOutAsync()
    {
        await _account.InvokeAsync("account.signOut");
        _accountState = null;
        _accountProfile = null;
        await RefreshAccountPresentationAsync();
        _toasts.Notify(Strings.Account_Notice_SignedOut);
    }

    /// <summary>当前登录账户的三方绑定状态。未登录时模块会报错，调用方先看 <see cref="IsSignedIn"/>。</summary>
    public async Task<List<PlatformBindingDto>?> GetBindingsAsync() =>
        await _account.InvokeAsync("account.bindings", AccountJsonContext.Default.ListPlatformBindingDto);

    /// <summary>各三方平台的可用性（本机有没有装 Steam / Epic 客户端等）。</summary>
    public async Task<List<PlatformStatusDto>?> GetPlatformStatusesAsync() =>
        await _account.InvokeAsync("account.platforms", AccountJsonContext.Default.ListPlatformStatusDto);

    /// <summary>本机 Steam 库里扫到的 Paradox 游戏，供 Steam 绑定时选择。</summary>
    public async Task<List<SteamGameDto>?> GetSteamGamesAsync() =>
        await _account.InvokeAsync("account.steam.games", AccountJsonContext.Default.ListSteamGameDto);    /// <summary>
    /// 绑定平台。Steam 绑定可带 <paramref name="appId"/> 指定用哪款游戏出票据；
    /// Epic 绑定走设备码完成后由模块自动落库，这里只在显式传 idToken 时使用。
    /// </summary>
    public async Task BindPlatformAsync(string platform, int? appId = null)
    {
        await _account.InvokeAsync("account.bind", new { platform, appId });
    }

    public async Task UnbindPlatformAsync(string platform)
    {
        await _account.InvokeAsync("account.unbind", new { platform });
    }

    public async Task RegisterAsync(
        string email, string password, string country, string dateOfBirth, bool marketing)
    {
        await _account.InvokeAsync("account.register", new
        {
            email,
            password,
            country,
            dateOfBirth,
            marketingPermission = marketing,
        });
    }

    /// <summary>读取邮件订阅状态。返回 null 表示模块未给出结果。</summary>
    public async Task<bool?> GetNewsletterAsync()
    {
        var element = await _account.InvokeAsync("account.newsletter.get");
        return element is { ValueKind: System.Text.Json.JsonValueKind.True or System.Text.Json.JsonValueKind.False }
            ? element.Value.GetBoolean()
            : null;
    }

    public async Task SetNewsletterAsync(bool subscribed)
    {
        await _account.InvokeAsync("account.newsletter.set", new { subscribed });
    }

    public async Task<EulaInfoDto?> GetEulaAsync() =>
        await _account.InvokeAsync("account.eula", AccountJsonContext.Default.EulaInfoDto);

    /// <summary>发起 Epic 设备码授权。返回的 short code 与验证地址由界面呈现。</summary>
    public async Task<EpicDeviceCodeDto?> BeginEpicAsync() =>
        await _account.InvokeAsync("account.epic.begin", AccountJsonContext.Default.EpicDeviceCodeDto);

    public async Task<EpicAuthStatusDto?> GetEpicStatusAsync() =>
        await _account.InvokeAsync("account.epic.status", AccountJsonContext.Default.EpicAuthStatusDto);

    /// <summary>用系统浏览器打开 Epic 验证页（账户模块拼好的 verificationUriComplete）。</summary>
    public async Task OpenEpicPageAsync() =>
        await _account.InvokeAsync("account.epic.open");

    public async Task CancelEpicAsync() =>
        await _account.InvokeAsync("account.epic.cancel");

    // ───────────────────────── 时间格式 ─────────────────────────

    /// <summary>
    /// 相对时间。分钟以内「刚刚」，24 小时内按小时，30 天内按天，再久给日期。
    /// 阈值与原有实现一致，四舍五入而不是截断：显示 59 分钟而不是 1 小时更符合直觉。
    /// </summary>
    public static string FormatRelative(DateTimeOffset at, DateTimeOffset? now = null)
    {
        var reference = now ?? DateTimeOffset.Now;
        var minutes = (int)Math.Round((reference - at).TotalMinutes);

        if (minutes < 1) return Strings.Format_JustNow;
        if (minutes < 60) return Strings.Format_MinutesAgo(minutes);

        var hours = (int)Math.Round(minutes / 60d);
        if (hours < 24) return Strings.Format_HoursAgo(hours);

        var days = (int)Math.Round(hours / 24d);
        if (days == 1) return Strings.Format_Yesterday;
        if (days < 30) return Strings.Format_DaysAgo(days);

        return at.ToLocalTime().ToString("d", CultureInfo.CurrentCulture);
    }

    public static string FormatAbsolute(DateTimeOffset at) =>
        at.ToLocalTime().ToString("yyyy/MM/dd HH:mm", CultureInfo.CurrentCulture);

    private static string Format(string template, params object?[] values) => Strings.Format(template, values);

    public void Dispose()
    {
        _account.Dispose();
    }
}

/// <summary>编辑 / 删除请求的载荷。<c>Item</c> 为 null 表示新增。</summary>
public sealed class EditRequestEventArgs(GameItem? item) : EventArgs
{
    public GameItem? Item { get; } = item;

    public bool IsNew => Item is null;
}

/// <summary>一条启动记录在界面上的投影：条目 + 相对时间 + 绝对时间。</summary>
public sealed class LaunchEntry(GameItem game, string relative, string absolute)
{
    public GameItem Game { get; } = game;

    public string Name => Game.Name;

    public BitmapImage? Cover => Game.Cover;

    public string Initial => Game.Initial;

    public string Relative { get; } = relative;

    public string Absolute { get; } = absolute;
}

/// <summary>
/// 详情卡历史时间线上的一行：同一款游戏只换时间，不需要再带条目引用。
/// 保留原始时刻以便排序或未来的悬停提示直接取用。
/// </summary>
public sealed class LaunchStamp(DateTimeOffset at, string absolute, string relative)
{
    public DateTimeOffset At { get; } = at;

    public string Absolute { get; } = absolute;

    public string Relative { get; } = relative;
}
