using System.Text.Json;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>
/// 读取 Paradox 游戏安装目录里的 launcher-settings.json，把游戏自身声明的版本串交给界面。
/// 版本属于安装目录的静态元数据，不启动游戏，也不访问注册表或网络。
/// </summary>
public class GameVersionService
{
    private const string SettingsFileName = "launcher-settings.json";
    private const long MaxSettingsBytes = 1024 * 1024;
    private const int MaxVersionLength = 80;

    /// <summary>
    /// 版本串缓存。版本来自安装目录的静态文件，同一款游戏不必反复读盘；
    /// 读失败不写缓存，下次选中还能重试。
    /// </summary>
    private readonly Dictionary<string, string?> _cache = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>找不到版本文件或字段时返回 null，界面据此隐藏版本行。</summary>
    public string? GetVersion(string executablePath)
    {
        var fullPath = NormalizeExecutablePath(executablePath);
        if (_cache.TryGetValue(fullPath, out var cached)) return cached;

        var settingsPath = Path.Combine(Path.GetDirectoryName(fullPath) ?? string.Empty, SettingsFileName);
        string? version = null;

        try
        {
            var info = new FileInfo(settingsPath);
            if (info.Exists && info.Length is > 0 and <= MaxSettingsBytes)
            {
                using var document = JsonDocument.Parse(File.ReadAllText(settingsPath));
                var root = document.RootElement;
                if (root.ValueKind == JsonValueKind.Object)
                {
                    // rawVersion 是给启动器用的短版本；version 是带代号的长展示串，放最后兜底
                    foreach (var propertyName in new[] { "rawVersion", "version" })
                    {
                        if (!root.TryGetProperty(propertyName, out var element)
                            || element.ValueKind != JsonValueKind.String)
                        {
                            continue;
                        }

                        var value = element.GetString()?.Trim();
                        if (string.IsNullOrWhiteSpace(value)) continue;

                        version = value.Length <= MaxVersionLength ? value : value[..MaxVersionLength];
                        break;
                    }
                }
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException
                                       or JsonException or System.Security.SecurityException)
        {
            // 版本文件损坏或读不了时按「没有版本」处理，首页继续可用
            return null;
        }

        _cache[fullPath] = version;
        return version;
    }

    /// <summary>版本串统一带 v 前缀：EU4 的 rawVersion 自带 v，HoI4 的不带。</summary>
    public static string? Label(string? version)
    {
        if (string.IsNullOrWhiteSpace(version)) return null;
        return version.StartsWith('v') || version.StartsWith('V') ? version : $"v{version}";
    }

    private static string NormalizeExecutablePath(string executablePath)
    {
        if (string.IsNullOrWhiteSpace(executablePath) || executablePath.Length > 32768)
        {
            throw new ArgumentException("executablePath 必须是非空绝对路径");
        }

        if (!Path.IsPathFullyQualified(executablePath))
        {
            throw new ArgumentException("executablePath 必须是绝对路径");
        }

        try
        {
            return Path.GetFullPath(executablePath);
        }
        catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException
                                       or IOException or UnauthorizedAccessException or System.Security.SecurityException)
        {
            throw new ArgumentException("executablePath 不是有效路径", ex);
        }
    }
}
