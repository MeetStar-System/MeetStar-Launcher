using System.Globalization;
using System.IO;
using System.Windows;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using MeetStar_Launcher.Backend.Services;
using MeetStar_Launcher.Backend.Theming;
using MeetStar_Launcher.Backend.ViewModels;

namespace MeetStar_Launcher.Backend;

/// <summary>
/// 应用入口与依赖装配。
///
/// 与原 WinForms 版本相比这里只多一件事：WPF 的 <c>Application.Run</c> 之前要先把
/// 主题资源算好写进 <see cref="Application.Resources"/>，否则第一帧会用空刷子渲染。
/// 单实例、系统版本检查、激活已有窗口的逻辑原样保留在 <see cref="Program"/>。
/// </summary>
public partial class App : Application
{
    /// <summary>装配出来的服务集合。窗口关闭时统一释放。</summary>
    internal AppServices? Services { get; private set; }

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        // PerMonitorV2：多显示器与不同缩放比例下窗口按实际 DPI 排版，不被系统拉伸
        try
        {
            AppContext.SetSwitch("Switch.System.Windows.DoNotScaleForDpiChanges", false);
        }
        catch (ArgumentException)
        {
            // 老框架上这个开关名不存在；默认行为已经是正确的
        }

        DispatcherUnhandledException += OnDispatcherUnhandledException;

        var config = new ConfigService();
        var appearance = new AppearanceService(config);
        var toasts = new ToastService();
        var account = AccountClient.Create(ConfigService.DefaultDirectory);
        var library = new GameLibrary(
            config,
            new AppLauncherService(),
            new ParadoxDetectionService(),
            new GameVersionService(),
            new SteamArtworkService(),
            appearance);

        var viewModel = new MainViewModel(
            appearance, library, new DialogService(), toasts, account, config, Dispatcher);

        Services = new AppServices(config, appearance, library, account, toasts, viewModel);

        // 主题必须在建窗之前算好：窗口的 Background 绑的是 Brush.WindowFill
        appearance.Apply();        var window = new MainWindow(viewModel, appearance);
        MainWindow = window;
        window.Show();

        _ = viewModel.InitializeAsync();
    }

    /// <summary>
    /// 兜住 UI 线程上没被处理的异常。
    ///
    /// 不弹「继续 / 退出」对话框：本应用没有可恢复的文档状态，让用户选「继续」只会
    /// 把界面留在半坏的状态里。写日志、给一条可读提示，然后退出。
    /// </summary>
    private void OnDispatcherUnhandledException(object sender, DispatcherUnhandledExceptionEventArgs e)
    {
        Diagnostics.Error("未处理的异常", e.Exception);

        try
        {
            MessageBox.Show(
                $"MeetStar Launcher 遇到意外错误，即将退出。\n\n{e.Exception.Message}\n\n" +
                "诊断日志位于 %LOCALAPPDATA%\\MeetStar-Launcher\\logs\\host.log",
                "MeetStar Launcher",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
        }
        catch (InvalidOperationException)
        {
            // 连消息框都起不来（会话已断开）：日志已经写了，直接退
        }

        e.Handled = true;
        Shutdown(1);
    }

    protected override void OnExit(ExitEventArgs e)
    {
        Services?.Dispose();
        base.OnExit(e);
    }

    /// <summary>
    /// 从程序集的 WPF 资源里取窗口图标。
    /// ApplicationIcon 只写 Win32 资源段，Window.Icon 读不到，必须另走 pack URI。
    /// </summary>
    internal static BitmapFrame? LoadWindowIcon()
    {
        try
        {
            var resource = new Uri("pack://application:,,,/Assets/app.ico", UriKind.Absolute);
            return BitmapFrame.Create(resource, BitmapCreateOptions.None, BitmapCacheOption.OnLoad);
        }
        catch (Exception ex) when (ex is IOException or NotSupportedException or ArgumentException
                                       or InvalidOperationException)
        {
            return null;
        }
    }
}

/// <summary>装配好的服务集合。字段顺序即初始化顺序，释放顺序由字段顺序保证。</summary>
internal sealed class AppServices(
    ConfigService config,
    AppearanceService appearance,
    GameLibrary library,
    AccountClient account,
    ToastService toasts,
    MainViewModel viewModel) : IDisposable
{
    public ConfigService Config { get; } = config;

    public AppearanceService Appearance { get; } = appearance;

    public GameLibrary Library { get; } = library;

    public AccountClient Account { get; } = account;

    public ToastService Toasts { get; } = toasts;

    public MainViewModel ViewModel { get; } = viewModel;

    public void Dispose()
    {
        ViewModel.Dispose();
        Account.Dispose();
    }
}
