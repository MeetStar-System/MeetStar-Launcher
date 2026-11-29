using System.Text.Json;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>
/// 读取 Paradox 游戏安装目录里的 launcher-settings.json，把游戏自身声明的版本串交给前端。
/// 版本属于安装目录的静态元数据，不启动游戏，也不访问注册表或网络。
/// </summary>
public class GameVersionService
{
    private const string SettingsFileName = "launcher-settings.json";
    private const long MaxSettingsBytes = 1024 * 1024;
    private const int MaxVersionLength = 80;

    /// <summary>找不到版本文件或字段时返回 null，由前端隐藏版本行。</summary>
    public string? GetVersion(string executablePath)
    {
        var fullPath = NormalizeExecutablePath(executablePath);
        var settingsPath = Path.Combine(Path.GetDirectoryName(fullPath) ?? string.Empty, SettingsFileName);

        try
        {
            var info = new FileInfo(settingsPath);
            if (!info.Exists || info.Length <= 0 || info.Length > MaxSettingsBytes) return null;

            using var document = JsonDocument.Parse(File.ReadAllText(settingsPath));
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return null;

            // rawVersion 是给启动器用的短版本；version 是带代号的长展示串，放最后兜底
            foreach (var propertyName in new[] { "rawVersion", "version" })
            {
                if (!root.TryGetProperty(propertyName, out var element)
                    || element.ValueKind != JsonValueKind.String)
                {
                    continue;
                }

                var version = element.GetString()?.Trim();
                if (string.IsNullOrWhiteSpace(version)) continue;
                return version.Length <= MaxVersionLength ? version : version[..MaxVersionLength];
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException
                                       or JsonException or System.Security.SecurityException)
        {
            // 版本文件损坏或读不了时按“没有版本”处理，首页继续可用
        }

        return null;
    }

    private static string NormalizeExecutablePath(string executablePath)
    {
        if (string.IsNullOrWhiteSpace(executablePath) || executablePath.Length > 32768)
        {
            throw new ArgumentException("app.version 的 executablePath 必须是非空绝对路径");
        }

        if (!Path.IsPathFullyQualified(executablePath))
        {
            throw new ArgumentException("app.version 的 executablePath 必须是绝对路径");
        }

        try
        {
            return Path.GetFullPath(executablePath);
        }
        catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException
                                       or IOException or UnauthorizedAccessException or System.Security.SecurityException)
        {
            throw new ArgumentException("app.version 的 executablePath 不是有效路径", ex);
        }
    }
}
