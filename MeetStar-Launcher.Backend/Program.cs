using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;

namespace MeetStar_Launcher.Backend;

internal static class Program
{
    private const int SW_RESTORE = 9;

    /// <summary>
    /// 单实例监听端口基数。回环端口在整机范围内共享，所以按登录会话加偏移，
    /// 让同时登录的两个用户各自拿到自己的实例，而不是让先登录的那个吞掉后来者的启动请求。
    /// </summary>
    private const int InstancePortBase = 51000;

    /// <summary>会话号取模：同一会话内的进程算出同一个端口，不同会话的端口互不重叠。</summary>
    private const int InstancePortCount = 100;

    // 握手内容带版本号：端口被无关程序占用时靠它区分，也留出后续携带参数（如打开文件）的余地。
    private const string ActivateRequest = "MEETSTAR/1 ACTIVATE";

    private const string ActivateAck = "MEETSTAR/1 OK";

    /// <summary>
    ///  The main entry point for the application.
    /// </summary>
    [STAThread]
    private static void Main()
    {
        // 最低系统要求：Windows 10 1809（build 17763）
        if (Environment.OSVersion.Version.Build < 17763)
        {
            MessageBox.Show(
                "MeetStar Launcher 需要 Windows 10（1809 及以上）或 Windows 11。",
                "系统不支持", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        // 单实例靠回环端口做：bind 是原子的，抢到端口的那个进程就是主实例，
        // 后来的实例连上去请求激活，然后自己退出。WebView2 的用户数据目录同一时刻
        // 只认一个浏览器进程，第二个实例强行启动会拿到 0x800700AA（ERROR_BUSY）。
        var listener = TryListen();
        if (listener is null && TryActivatePrimary())
        {
            return;
        }

        ApplicationConfiguration.Initialize();
        var form = new Forms.MainForm();

        // 提前建好窗口句柄：次实例可能在消息循环启动前就连接上来，BeginInvoke 要求句柄已存在。
        _ = form.Handle;

        if (listener is not null)
        {
            _ = Task.Run(() => AcceptLoop(listener, form));
        }

        Application.Run(form);
        listener?.Stop();
    }

    private static int InstancePort => InstancePortBase + (int)(Process.GetCurrentProcess().SessionId % InstancePortCount);

    /// <summary>
    /// 只监听 127.0.0.1：不暴露到局域网，也不会触发防火墙放行提示。
    /// 返回 null 表示端口已被占用，此时用 <see cref="TryActivatePrimary"/> 判断占用者是不是本程序的已有实例。
    /// </summary>
    private static TcpListener? TryListen()
    {
        var listener = new TcpListener(IPAddress.Loopback, InstancePort);
        try
        {
            listener.Start();
            return listener;
        }
        catch (SocketException)
        {
            listener.Stop();
            return null;
        }
    }

    /// <summary>
    /// 请求已有实例把窗口带到前台。返回 true 表示对端按协议应答，说明它就是主实例。
    /// 端口被别的程序占着时对端不会给出正确应答，调用方照常启动，只是本进程没有单实例保护。
    /// 连接失败会重试 1 秒：两个实例同时双击启动时，抢到端口的那个可能还没走到 Listen。
    /// </summary>
    private static bool TryActivatePrimary()
    {
        for (var attempt = 0; attempt < 10; attempt++)
        {
            if (attempt > 0)
            {
                Thread.Sleep(100);
            }

            var result = TryRequestActivation();
            if (result.HasValue)
            {
                return result.Value;
            }
        }

        return false;
    }

    /// <summary>
    /// 返回 null 表示端口上没有监听者（主实例可能还没开始 Listen，值得重试）；
    /// 返回 false 表示对端连着但没按协议应答，端口归别的程序所有，重试只是拖慢启动。
    /// </summary>
    private static bool? TryRequestActivation()
    {
        try
        {
            using var client = new TcpClient();
            client.Connect(IPAddress.Loopback, InstancePort);
            using var stream = client.GetStream();
            stream.ReadTimeout = 1000;
            stream.WriteTimeout = 1000;

            var request = Encoding.UTF8.GetBytes(ActivateRequest);
            stream.Write(request, 0, request.Length);

            var buffer = new byte[ActivateAck.Length];
            var read = 0;
            while (read < buffer.Length)
            {
                var count = stream.Read(buffer, read, buffer.Length - read);
                if (count == 0)
                {
                    break;
                }

                read += count;
            }

            return Encoding.UTF8.GetString(buffer, 0, read) == ActivateAck;
        }
        catch (SocketException)
        {
            return null;
        }
        catch (Exception ex) when (ex is IOException or ObjectDisposedException)
        {
            return false;
        }
    }

    private static void AcceptLoop(TcpListener listener, Form form)
    {
        while (true)
        {
            TcpClient client;
            try
            {
                client = listener.AcceptTcpClient();
            }
            catch (Exception ex) when (ex is SocketException or ObjectDisposedException or InvalidOperationException)
            {
                // 监听器随 Application.Run 结束而停止
                return;
            }

            _ = Task.Run(() => HandleClient(client, form));
        }
    }

    private static void HandleClient(TcpClient client, Form form)
    {
        using (client)
        {
            try
            {
                client.ReceiveTimeout = 1000;
                using var stream = client.GetStream();

                var buffer = new byte[ActivateRequest.Length];
                var read = 0;
                while (read < buffer.Length)
                {
                    var count = stream.Read(buffer, read, buffer.Length - read);
                    if (count == 0)
                    {
                        return;
                    }

                    read += count;
                }

                if (Encoding.UTF8.GetString(buffer) != ActivateRequest)
                {
                    return;
                }

                var ack = Encoding.UTF8.GetBytes(ActivateAck);
                stream.Write(ack, 0, ack.Length);

                ActivateWindow(form);
            }
            catch (Exception ex) when (ex is SocketException or IOException or ObjectDisposedException or InvalidOperationException)
            {
                // 对端提前断开或窗体已销毁：激活请求没有重试价值
            }
        }
    }

    /// <summary>
    /// 把已有窗口带到前台。Windows 会把后台进程的 SetForegroundWindow 降级成闪烁任务栏图标，
    /// 所以先 BeginInvoke 回 UI 线程，再由 SW_RESTORE 处理最小化状态。
    /// </summary>
    private static void ActivateWindow(Form form)
    {
        form.BeginInvoke((Action)(() =>
        {
            if (form.IsDisposed)
            {
                return;
            }

            if (form.WindowState == FormWindowState.Minimized)
            {
                form.WindowState = FormWindowState.Normal;
            }

            ShowWindow(form.Handle, SW_RESTORE);
            SetForegroundWindow(form.Handle);
        }));
    }

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);
}
