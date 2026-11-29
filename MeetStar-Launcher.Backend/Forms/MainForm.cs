using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using MeetStar_Launcher.Backend.Ipc;
using MeetStar_Launcher.Backend.Services;

namespace MeetStar_Launcher.Backend.Forms;

/// <summary>
/// 主窗体：无边框，标题栏由前端绘制（app-region: drag），
/// 通过 WM_NCCALCSIZE 剥离原生非客户区，同时保留 WS_THICKFRAME 获得系统贴靠与四边缩放。
/// Debug 模式导航到 Vite 开发服务器（热更新），Release 通过虚拟域名加载本地打包产物。
/// </summary>
public class MainForm : Form, IWindowController
{
    private const string DevServerUrl = "http://localhost:5173/";
    private const string VirtualHost = "app.local";
    private const int WM_NCCALCSIZE = 0x0083;

    /// <summary>ERROR_BUSY：WebView2 用户数据目录已被另一个浏览器进程占用。</summary>
    private const int ErrorBusy = unchecked((int)0x800700AA);

    private readonly WebView2 _webView = new();
    private CoreWebView2Environment? _environment;

    /// <summary>可选功能模块句柄（目前为账户）。模块缺席时为 null，随窗体退出释放。</summary>
    private IDisposable? ExternalModule { get; set; }

    public MainForm()
    {
        // 任务栏按钮与 Alt-Tab 读的是窗口图标，不是 exe 的 Win32 资源图标；
        // 不显式赋值会退到 WinForms 的默认图标（与 exe 图标无关）。
        // 本窗体剥掉了非客户区（WM_NCCALCSIZE），没有原生标题栏，不受影响的是窗口外框。
        Icon = LoadAppIcon();
        Text = "MeetStar Launcher";
        Size = new Size(1000, 650);
        MinimumSize = new Size(800, 500);
        StartPosition = FormStartPosition.CenterScreen;

        // 保留 Sizable（WS_THICKFRAME）：缩放边框与 Aero 贴靠由 DWM 提供，
        // 视觉上的标题栏/边框在 WM_NCCALCSIZE 中剥离，由前端绘制
        FormBorderStyle = FormBorderStyle.Sizable;

        _webView.Dock = DockStyle.Fill;
        Controls.Add(_webView);

        Load += async (_, _) => await InitializeWebViewAsync();
    }

    /// <summary>
    /// 从嵌入资源读 app.ico。按 256 请求，Icon 会挑最接近的可用帧（当前 ico 实际返回 128）：
    /// 任务栏与 Alt-Tab 用大图标，大图缩小比 32 帧放大清楚。
    /// 资源缺失或格式异常时退回系统默认图标，不让窗体因为图标启动失败。
    /// </summary>
    private static Icon LoadAppIcon()
    {
        using var stream = typeof(MainForm).Assembly.GetManifestResourceStream("app.ico");
        if (stream is null)
        {
            return (Icon)SystemIcons.Application.Clone();
        }

        // Icon 可能延迟读取流，先把文件读成数组，避免 using 释放后取不到帧
        using var buffer = new MemoryStream();
        stream.CopyTo(buffer);
        var data = buffer.ToArray();

        return TryCreateIcon(data, 256) ?? TryCreateIcon(data, 32) ?? (Icon)SystemIcons.Application.Clone();
    }

    private static Icon? TryCreateIcon(byte[] data, int size)
    {
        try
        {
            return new Icon(new MemoryStream(data), size, size);
        }
        catch (ArgumentException)
        {
            return null;
        }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        // 向 DWM 扩展 1px 客户区：恢复四边拖拽缩放的命中区域（视觉不可见）
        var margins = new MARGINS(1, 1, 1, 1);
        DwmExtendFrameIntoClientArea(Handle, ref margins);
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        // 功能模块持有 HttpClient 与信号量，随宿主退出统一释放（缺席时为 null）
        ExternalModule?.Dispose();
        base.OnFormClosed(e);
    }

    protected override void WndProc(ref Message m)
    {
        // wParam 非 0 表示需要重新计算非客户区：返回 0 即剥离全部原生边框/标题栏
        if (m.Msg == WM_NCCALCSIZE && m.WParam != IntPtr.Zero)
        {
            return;
        }
        base.WndProc(ref m);
    }

    private async Task InitializeWebViewAsync()
    {
        // 显式指定用户数据目录，避免打包安装到 Program Files 后默认目录不可写
        var userDataFolder = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "MeetStar-Launcher", "WebView2");
        try
        {
            // CreateAsync 与 EnsureCoreWebView2Async 都会失败（用户数据目录不可写、
            // WebView2 Loader 起不来），两处放在同一个 try 内：从 Load 的 async void
            // 处理器逃出去的异常会终止进程，只留下一个没有处置步骤的堆栈对话框。
            // 目录创建也放进来：没有写权限时同样会抛异常，同样会逃出去。
            DebugLog($"webview init: udf={userDataFolder}");
            Directory.CreateDirectory(userDataFolder);

            _environment = await CoreWebView2Environment.CreateAsync(null, userDataFolder);
            DebugLog($"webview env ok: {_environment.BrowserVersionString}");

            await _webView.EnsureCoreWebView2Async(_environment);
            DebugLog("webview controller ok");
        }
        catch (WebView2RuntimeNotFoundException ex)
        {
            DebugLog($"webview init failed: runtime missing {ex.Message}");
            FailStartup(
                "未检测到 WebView2 Runtime。\n\n请安装 Microsoft Edge WebView2 Runtime 后重试：\nhttps://developer.microsoft.com/microsoft-edge/webview2/");
            return;
        }
        catch (COMException ex) when (ex.HResult == ErrorBusy)
        {
            DebugLog($"webview init failed: 0x{ex.HResult:X8} {ex.Message}");
            FailStartup(
                "WebView2 无法初始化：用户数据目录已被占用。\n\n" +
                userDataFolder + "\n\n" +
                "另一个 MeetStar Launcher 正在使用该目录，或上次异常退出留下的 msedgewebview2.exe 尚未结束。\n" +
                "先关闭正在运行的启动器；任务管理器中没有残留的 msedgewebview2.exe 时，把上面的目录改名" +
                "（例如 WebView2.old），再启动启动器让它重建一份干净的配置。");
            return;
        }
        catch (Exception ex)
        {
            DebugLog($"webview init failed: {ex.GetType().Name} 0x{ex.HResult:X8} {ex.Message}");
            FailStartup("WebView2 初始化失败。\n\n" + ex.Message);
            return;
        }

        var core = _webView.CoreWebView2;

#if DEBUG
        core.Settings.AreDevToolsEnabled = true;
#else
        core.Settings.AreDevToolsEnabled = false;
#endif

        // 开启非客户区支持：前端 CSS app-region: drag 区域成为可拖拽标题栏，
        // 双击最大化、系统菜单等行为由 WebView2 自动映射
        core.Settings.IsNonClientRegionSupportEnabled = true;

        // IPC 通道：前端 postMessage({ id, method, params })，
        // 宿主在 WebMessageReceived 中分发并回 postMessage({ id, ok, result | error })
        var dispatcher = new IpcDispatcher(
            new ConfigService(), new AppLauncherService(), new DialogService(),
            new ParadoxDetectionService(), new SteamArtworkService(),
            new GameVersionService(), this);

#if MEETSTAR_ACCOUNTS
        // 账户模块来自私有子模块 MeetStar-Launcher.Accounts（见 .gitmodules）：
        // 它只交出「方法名 → 处理器」表，协议、会话、参数解析与错误码都在子模块内。
        // 子模块未检出时本段不存在，account.* 不注册，前端经 modules.list 得知账户模块缺席。
        var accounts = MeetStar.Launcher.Accounts.AccountIpcEndpoint.Create(Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MeetStar-Launcher"));
        ExternalModule = accounts;
        dispatcher.RegisterExternal(accounts.ModuleId, accounts.Handlers);
#endif

        // 模块装配结果落诊断日志：前端显示「功能不可用」时先看这一行
        DebugLog($"modules: {string.Join(", ", dispatcher.Modules)}");

        core.WebMessageReceived += async (_, e) =>
        {
            var response = await dispatcher.HandleAsync(e.WebMessageAsJson);
            if (response is null)
            {
                return;
            }

            // 处理期间窗口可能已关闭：WebView2 已释放时丢弃响应，避免 ObjectDisposed 崩溃
            if (_webView.IsDisposed || IsDisposed || Disposing)
            {
                return;
            }

            try
            {
                _webView.CoreWebView2.PostWebMessageAsJson(response);
            }
            catch (ObjectDisposedException)
            {
                // 关闭竞态，忽略
            }
        };

#if DEBUG
        core.Navigate(DevServerUrl);
#else
        var frontendRoot = ExtractFrontendToDisk();
        DebugLog($"frontend extracted: {frontendRoot}");
        core.SetVirtualHostNameToFolderMapping(
            VirtualHost, frontendRoot, CoreWebView2HostResourceAccessKind.Allow);
        core.NavigationStarting += (_, e) => DebugLog($"NavigationStarting: {e.Uri}");
        core.NavigationCompleted += async (_, e) =>
        {
            DebugLog($"NavigationCompleted ok={e.IsSuccess} http={e.HttpStatusCode} err={e.WebErrorStatus}");
            // 诊断：Vue 挂载后 #app 会有内容，长度 > 0 即渲染成功
            var appLen = await core.ExecuteScriptAsync("document.getElementById('app')?.innerHTML.length ?? -1");
            DebugLog($"app-html-len: {appLen}");
        };
        core.Navigate($"https://{VirtualHost}/index.html");
#endif
    }

    /// <summary>
    /// 启动失败退出。异常从 Load 的 async void 处理器抛出会走 WinForms 未处理异常对话框，
    /// 那个对话框只有堆栈、没有可照做的处置，所以这里统一收口：写诊断日志、给一条可读提示、关窗。
    /// </summary>
    private void FailStartup(string message)
    {
        var oneLine = string.Join(" ", message.Split(
            '\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries));
        DebugLog($"startup failure: {oneLine}");
        MessageBox.Show(message, "MeetStar Launcher", MessageBoxButtons.OK, MessageBoxIcon.Error);
        Close();
    }

    /// <summary>
    /// 诊断日志。同时写用户目录与 %TEMP%：两处都可能因权限或清理策略失效，
    /// 只写一处时启动失败会没有痕迹，排查要重跑。
    /// </summary>
    private static void DebugLog(string message)
    {
        var line = $"{DateTime.Now:HH:mm:ss.fff} {message}{Environment.NewLine}";
        var paths = new[]
        {
            Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "MeetStar-Launcher", "logs", "host.log"),
            Path.Combine(Path.GetTempPath(), "msl-debug.log"),
        };

        foreach (var path in paths)
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                File.AppendAllText(path, line);
            }
            catch
            {
                // 诊断日志失败不影响主流程
            }
        }
    }

    /// <summary>
    /// 把内嵌的前端产物解压到用户目录（每次启动全量覆盖，产物仅 ~300KB），
    /// 供 SetVirtualHostNameToFolderMapping 以虚拟域名伺服。
    /// 清单名格式：frontend\assets\index-xxx.js（LogicalName 保留反斜杠）。
    /// 前缀 frontend\ 是资源命名空间，与前端仓库目录名无关，
    /// 需与 csproj 中 EmbeddedResource 的 LogicalName 前缀保持一致。
    /// </summary>
    private static string ExtractFrontendToDisk()
    {
        const string Prefix = "frontend\\";
        var root = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "MeetStar-Launcher", "frontend");
        var assembly = typeof(MainForm).Assembly;
        var count = 0;

        foreach (var name in assembly.GetManifestResourceNames())
        {
            if (!name.StartsWith(Prefix, StringComparison.Ordinal))
            {
                continue;
            }

            var relative = name[Prefix.Length..].Replace('\\', Path.DirectorySeparatorChar);
            var target = Path.Combine(root, relative);
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);

            using var input = assembly.GetManifestResourceStream(name);
            if (input is null)
            {
                continue;
            }

            using var output = File.Create(target);
            input.CopyTo(output);
            count++;
        }

        DebugLog($"extracted {count} files");
        return root;
    }

    private static string GetMimeType(string path)
    {
        var ext = Path.GetExtension(path).ToLowerInvariant();
        return ext switch
        {
            ".html" => "text/html; charset=utf-8",
            ".js" => "text/javascript",
            ".mjs" => "text/javascript",
            ".css" => "text/css; charset=utf-8",
            ".svg" => "image/svg+xml",
            ".png" => "image/png",
            ".jpg" or ".jpeg" => "image/jpeg",
            ".ico" => "image/x-icon",
            ".webp" => "image/webp",
            ".woff2" => "font/woff2",
            ".woff" => "font/woff",
            ".ttf" => "font/ttf",
            ".json" or ".map" => "application/json",
            _ => "application/octet-stream",
        };
    }

    public void MinimizeWindow() => WindowState = FormWindowState.Minimized;

    public string ToggleMaximizeWindow()
    {
        WindowState = WindowState == FormWindowState.Maximized
            ? FormWindowState.Normal
            : FormWindowState.Maximized;
        return WindowState == FormWindowState.Maximized ? "maximized" : "normal";
    }

    public void CloseWindow() => Close();

    [StructLayout(LayoutKind.Sequential)]
    private struct MARGINS
    {
        public int Left;
        public int Right;
        public int Top;
        public int Bottom;

        public MARGINS(int left, int right, int top, int bottom)
        {
            Left = left;
            Right = right;
            Top = top;
            Bottom = bottom;
        }
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmExtendFrameIntoClientArea(IntPtr hWnd, ref MARGINS margins);
}
