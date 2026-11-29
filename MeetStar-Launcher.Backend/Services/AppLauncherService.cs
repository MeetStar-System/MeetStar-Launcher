using System.ComponentModel;
using System.Diagnostics;
using MeetStar_Launcher.Backend.Models;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>
/// 负责以独立进程启动应用条目。
/// </summary>
public class AppLauncherService
{
    public void Launch(LauncherApp app)
    {
        if (!File.Exists(app.ExecutablePath))
        {
            throw new FileNotFoundException(
                $"找不到可执行文件: {app.ExecutablePath}", app.ExecutablePath);
        }

        // 带自定义参数时保留直接启动，避免 Steam 协议丢掉参数。
        // 其余 Steam 库内游戏交给 Steam：客户端没启动时协议会先拉起 Steam，
        // 登录状态、DLC 与 overlay 都由 Steam 统一处理。
        if (string.IsNullOrWhiteSpace(app.Arguments))
        {
            var appId = SteamLibrary.ResolveAppId(app.ExecutablePath);
            if (appId > 0 && TryLaunchThroughSteam(appId)) return;
        }

        var startInfo = new ProcessStartInfo
        {
            FileName = app.ExecutablePath,
            Arguments = app.Arguments ?? string.Empty,
            WorkingDirectory = app.WorkingDirectory
                ?? Path.GetDirectoryName(app.ExecutablePath) ?? string.Empty,
            UseShellExecute = true,
        };

        Process.Start(startInfo);
    }

    private static bool TryLaunchThroughSteam(int appId)
    {
        try
        {
            Process.Start(new ProcessStartInfo($"steam://rungameid/{appId}")
            {
                UseShellExecute = true,
            });
            return true;
        }
        catch (Exception ex) when (ex is Win32Exception or InvalidOperationException)
        {
            // 协议处理器缺失或拒绝时回退到 exe，至少保留原来的启动路径
            return false;
        }
    }
}
