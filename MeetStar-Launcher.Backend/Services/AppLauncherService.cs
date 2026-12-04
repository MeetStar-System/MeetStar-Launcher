using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using MeetStar_Launcher.Backend.Models;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>
/// 启动应用条目。Paradox 游戏的启动流程按官方启动器的进程服务移植：
/// 参数取自游戏目录的 launcher-settings.json，Steam 版的 AppId 写进 SteamAppId 环境变量，
/// 子进程 stdio 收进临时文件，拉起后立即放手，退出码与 stderr 在后台回收。
/// </summary>
public class AppLauncherService
{
    private const string SettingsFileName = "launcher-settings.json";
    private const string SteamAppIdFileName = "steam_appid.txt";

    private static int _logSequence;

    /// <summary>启动一个条目；可执行文件缺失时抛 <see cref="FileNotFoundException"/>。</summary>
    public void Launch(LauncherApp app)
    {
        if (!File.Exists(app.ExecutablePath))
        {
            throw new FileNotFoundException(
                $"找不到可执行文件: {app.ExecutablePath}", app.ExecutablePath);
        }

        Start(BuildPlan(app));
    }

    /// <summary>
    /// 对应官方 pickExecutable + buildLaunchArgs：默认参数取 launcher-settings.json 的 exeArgs，
    /// 用户配置的 arguments 追加在后，与官方 extraArgs 的次序一致。
    /// </summary>
    private static LaunchPlan BuildPlan(LauncherApp app)
    {
        var exePath = Path.GetFullPath(app.ExecutablePath);
        var exeDir = Path.GetDirectoryName(exePath) ?? string.Empty;
        var settings = ParadoxSettings.Read(exeDir);

        var arguments = new List<string>(settings.ExeArgs);
        if (!string.IsNullOrWhiteSpace(app.Arguments))
        {
            arguments.Add(app.Arguments.Trim());
        }

        return new LaunchPlan(
            exePath,
            string.Join(' ', arguments),
            exeDir,
            ResolveSteamAppId(exePath, exeDir, settings.DistPlatform));
    }

    /// <summary>
    /// 官方按 distPlatform 判定是否为 Steam 版：是则读游戏目录的 steam_appid.txt，
    /// 缺失才退回清单反查。没有 launcher-settings.json 的条目（非 Paradox 游戏）直接走清单反查。
    /// </summary>
    private static int ResolveSteamAppId(string exePath, string exeDir, string? distPlatform)
    {
        if (distPlatform is null) return SteamLibrary.ResolveAppId(exePath);
        if (!string.Equals(distPlatform, "steam", StringComparison.OrdinalIgnoreCase)) return 0;

        var declaredPath = Path.Combine(exeDir, SteamAppIdFileName);
        try
        {
            if (File.Exists(declaredPath)
                && int.TryParse(File.ReadAllText(declaredPath).Trim(), NumberStyles.Integer,
                    CultureInfo.InvariantCulture, out var declared)
                && declared > 0)
            {
                return declared;
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // steam_appid.txt 读不到就按清单反查，启动流程继续
        }

        return SteamLibrary.ResolveAppId(exePath);
    }

    /// <summary>对应官方 spawnExecutable：拉起子进程并立即返回，不等待游戏退出。</summary>
    private static void Start(LaunchPlan plan)
    {
        var startInfo = new ProcessStartInfo
        {
            FileName = plan.FilePath,
            Arguments = plan.Arguments,
            WorkingDirectory = plan.WorkingDirectory,
            UseShellExecute = false,
            CreateNoWindow = true,
        };

        if (plan.SteamAppId > 0)
        {
            startInfo.Environment["SteamAppId"] = plan.SteamAppId.ToString(CultureInfo.InvariantCulture);
        }

        // 对应官方把子进程 stdio 收进临时文件：宿主是 WinExe，没有可继承的控制台，
        // 子进程直接继承会拿到无效句柄。这里走管道接住，再由 MonitorAsync 落到临时文件。
        startInfo.RedirectStandardInput = true;
        startInfo.RedirectStandardOutput = true;
        startInfo.RedirectStandardError = true;

        var stdoutPath = TempLogPath("game-out");
        var stderrPath = TempLogPath("game-err");

        try
        {
            var process = Process.Start(startInfo)
                ?? throw new InvalidOperationException($"无法启动进程: {plan.FilePath}");

            process.StandardInput.Close();
            AppendLog($"game started: pid={process.Id} exe={plan.FilePath} args=\"{plan.Arguments}\" "
                + $"steamAppId={plan.SteamAppId}");

            _ = Task.Run(() => MonitorAsync(process, stdoutPath, stderrPath));
        }
        catch (Win32Exception)
        {
            // exe 清单要求提权时 UseShellExecute=false 直接失败（ERROR_ELEVATION_REQUIRED），
            // 只有 ShellExecute 能弹 UAC。此时放弃 stdio 与 SteamAppId，先保证游戏能起来。
            startInfo.Environment.Remove("SteamAppId");
            startInfo.RedirectStandardInput = false;
            startInfo.RedirectStandardOutput = false;
            startInfo.RedirectStandardError = false;
            startInfo.UseShellExecute = true;
            Process.Start(startInfo);
        }
    }

    /// <summary>对应官方 handleProcessExited：把 stdio 落盘，游戏退出后记录退出码与 stderr。</summary>
    private static async Task MonitorAsync(Process process, string stdoutPath, string stderrPath)
    {
        try
        {
            await Task.WhenAll(
                CopyAsync(process.StandardOutput, stdoutPath),
                CopyAsync(process.StandardError, stderrPath));

            await process.WaitForExitAsync();
            AppendLog($"game exited: pid={process.Id} code=0x{process.ExitCode:X8}");

            if (process.ExitCode != 0)
            {
                AppendLog($"game stderr: {await ReadTailAsync(stderrPath)}");
            }
        }
        catch (Exception ex) when (ex is IOException or InvalidOperationException
                                       or UnauthorizedAccessException or ObjectDisposedException)
        {
            AppendLog($"game monitor stopped: {ex.GetType().Name}: {ex.Message}");
        }
        finally
        {
            process.Dispose();
        }
    }

    private static async Task CopyAsync(StreamReader reader, string path)
    {
        try
        {
            await using var writer = new StreamWriter(path, false);
            var buffer = new char[8192];
            int read;
            while ((read = await reader.ReadAsync(buffer)) > 0)
            {
                await writer.WriteAsync(buffer.AsMemory(0, read));
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException
                                       or InvalidOperationException or ObjectDisposedException)
        {
            // stdio 落盘失败只影响诊断信息，不打断启动流程
        }
    }

    private static async Task<string> ReadTailAsync(string path)
    {
        const int tailLength = 600;
        try
        {
            if (!File.Exists(path)) return "(无 stderr)";
            var text = await File.ReadAllTextAsync(path);
            var trimmed = text.Trim();
            if (trimmed.Length == 0) return "(无 stderr)";
            return trimmed.Length <= tailLength ? trimmed : trimmed[^tailLength..];
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            return $"(stderr 读取失败: {ex.GetType().Name})";
        }
    }

    private static string TempLogPath(string prefix) =>
        Path.Combine(Path.GetTempPath(),
            $"msl-{prefix}-{DateTime.Now:yyyyMMdd-HHmmss}-{Interlocked.Increment(ref _logSequence)}.log");

    /// <summary>写宿主的诊断日志；与 MainForm 的 DebugLog 同一份文件，读取时不区分来源。</summary>
    private static void AppendLog(string message)
    {
        var line = $"{DateTime.Now:HH:mm:ss.fff} {message}{Environment.NewLine}";
        try
        {
            var directory = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "MeetStar-Launcher", "logs");
            Directory.CreateDirectory(directory);
            File.AppendAllText(Path.Combine(directory, "host.log"), line);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // 诊断日志写不进去不影响启动
        }
    }

    private sealed record LaunchPlan(
        string FilePath, string Arguments, string WorkingDirectory, int SteamAppId);

    /// <summary>launcher-settings.json 里启动流程用到的两个字段。</summary>
    private sealed class ParadoxSettings
    {
        public IReadOnlyList<string> ExeArgs { get; init; } = Array.Empty<string>();

        public string? DistPlatform { get; init; }

        /// <summary>文件缺失或字段损坏时返回空设置，由调用方走非 Paradox 的回落分支。</summary>
        public static ParadoxSettings Read(string exeDir)
        {
            var path = Path.Combine(exeDir, SettingsFileName);
            try
            {
                if (!File.Exists(path)) return new ParadoxSettings();

                using var document = JsonDocument.Parse(File.ReadAllText(path));
                var root = document.RootElement;
                if (root.ValueKind != JsonValueKind.Object) return new ParadoxSettings();

                var exeArgs = new List<string>();
                if (root.TryGetProperty("exeArgs", out var declared) && declared.ValueKind == JsonValueKind.Array)
                {
                    foreach (var item in declared.EnumerateArray())
                    {
                        if (item.ValueKind != JsonValueKind.String) continue;
                        var value = item.GetString();
                        if (!string.IsNullOrWhiteSpace(value)) exeArgs.Add(value);
                    }
                }

                var platform = root.TryGetProperty("distPlatform", out var dist)
                               && dist.ValueKind == JsonValueKind.String
                    ? dist.GetString()
                    : null;

                return new ParadoxSettings { ExeArgs = exeArgs, DistPlatform = platform };
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
            {
                return new ParadoxSettings();
            }
        }
    }
}
