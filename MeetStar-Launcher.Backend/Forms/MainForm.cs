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

    private const string FrontendResourcePrefix = "MeetStar_Launcher.Backend.frontend.";

    private readonly WebView2 _webView = new();
    private CoreWebView2Environment? _environment;
    private IReadOnlyDictionary<string, string>? _frontendResources;

    public MainForm()
    {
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

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        // 向 DWM 扩展 1px 客户区：恢复四边拖拽缩放的命中区域（视觉不可见）
        var margins = new MARGINS(1, 1, 1, 1);
        DwmExtendFrameIntoClientArea(Handle, ref margins);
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
        Directory.CreateDirectory(userDataFolder);

        var environment = await CoreWebView2Environment.CreateAsync(null, userDataFolder);
        _environment = environment;

        try
        {
            await _webView.EnsureCoreWebView2Async(environment);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            MessageBox.Show(
                "未检测到 WebView2 Runtime。\n\n请安装 Microsoft Edge WebView2 Runtime 后重试：\nhttps://developer.microsoft.com/microsoft-edge/webview2/",
                "MeetStar Launcher", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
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
            new ConfigService(), new AppLauncherService(), new DialogService(), this);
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
        RegisterFrontendResourceServing(core);
        core.Navigate($"https://{VirtualHost}/index.html");
#endif
    }

    /// <summary>
    /// 前端产物嵌入程序集（frontend/dist → EmbeddedResource），
    /// Release 模式经 WebResourceRequested 从内存伺服，发行只有单个 exe。
    /// </summary>
    private void RegisterFrontendResourceServing(CoreWebView2 core)
    {
        var resources = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var name in typeof(MainForm).Assembly.GetManifestResourceNames())
        {
            if (!name.StartsWith(FrontendResourcePrefix, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }
            resources[name[FrontendResourcePrefix.Length..].Replace('\\', '/')] = name;
        }
        _frontendResources = resources;

        core.AddWebResourceRequestedFilter(
            $"https://{VirtualHost}/*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += (_, e) =>
        {
            var relative = new Uri(e.Request.Uri).AbsolutePath.TrimStart('/');
            if (relative.Length == 0)
            {
                relative = "index.html";
            }

            if (!_frontendResources.TryGetValue(relative, out var resourceName)
                && !_frontendResources.TryGetValue("index.html", out resourceName))
            {
                return;
            }

            var stream = typeof(MainForm).Assembly.GetManifestResourceStream(resourceName);
            if (stream is null)
            {
                return;
            }

            e.Response = _environment!.CreateWebResourceResponse(
                stream, 200, "OK", $"Content-Type: {GetMimeType(relative)}");
        };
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
