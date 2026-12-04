using System.IO;

namespace MeetStar_Launcher.Backend;

/// <summary>
/// 诊断日志。同时写用户目录与 %TEMP%：两处都可能因权限或清理策略失效，
/// 只写一处时启动失败会没有痕迹，排查要重跑。
/// 原实现散在 MainForm 与 AppLauncherService 里各写一份，这里收口成一个入口。
/// </summary>
internal static class Diagnostics
{
    private static readonly Lock Gate = new();

    private static string PrimaryPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "MeetStar-Launcher", "logs", "host.log");

    private static string FallbackPath => Path.Combine(Path.GetTempPath(), "msl-debug.log");

    internal static void Info(string message) => Write("INFO", message);

    internal static void Warn(string message) => Write("WARN", message);

    internal static void Error(string message, Exception? ex = null) =>
        Write("ERROR", ex is null ? message : $"{message} :: {ex.GetType().Name}: {ex.Message}");

    private static void Write(string level, string message)
    {
        var line = $"{DateTime.Now:HH:mm:ss.fff} {level} {message}{Environment.NewLine}";
        lock (Gate)
        {
            foreach (var path in (string[])[PrimaryPath, FallbackPath])
            {
                try
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                    File.AppendAllText(path, line);
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException
                                               or System.Security.SecurityException)
                {
                    // 诊断日志失败不影响主流程：写不进去就写不进，不为它抛异常
                }
            }
        }
    }
}
