using System.Globalization;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>
/// 读取 Steam 客户端缓存的库背景图（librarycache 下的 library_hero）。
/// 背景图属于 Steam 客户端资源，不在游戏安装目录里；只按 manifest 反查 AppId 后读缓存，
/// 不接受前端传入任意文件路径。
/// </summary>
public class SteamArtworkService
{
    /// <summary>单张背景图上限；实际 hero 约 200–300 KB，上限只用于挡住异常大文件。</summary>
    private const long MaxArtworkBytes = 8 * 1024 * 1024;

    private const string HeroFileName = "library_hero.jpg";
    private const string HeroChineseFileName = "library_hero_schinese.jpg";

    /// <summary>
    /// 按可执行文件路径找到 Steam AppId，再返回对应 hero 图的 data URL。
    /// 找不到 Steam 库、AppId 或图片时返回 null，由前端回退到封面。
    /// </summary>
    public string? GetArtwork(string executablePath, string? locale)
    {
        var fullPath = NormalizeExecutablePath(executablePath);
        var appId = SteamLibrary.ResolveAppId(fullPath);
        if (appId <= 0) return null;

        var heroPath = FindHeroPath(appId, locale);
        return heroPath is null ? null : TryReadDataUrl(heroPath);
    }

    /// <summary>IPC 输入不可信：拒绝相对路径、空串与异常长路径，并统一成绝对路径。</summary>
    private static string NormalizeExecutablePath(string executablePath)
    {
        if (string.IsNullOrWhiteSpace(executablePath) || executablePath.Length > 32768)
        {
            throw new ArgumentException("artwork.get 的 executablePath 必须是非空绝对路径");
        }

        if (!Path.IsPathFullyQualified(executablePath))
        {
            throw new ArgumentException("artwork.get 的 executablePath 必须是绝对路径");
        }

        try
        {
            return Path.GetFullPath(executablePath);
        }
        catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException
                                       or IOException or UnauthorizedAccessException or System.Security.SecurityException)
        {
            throw new ArgumentException("artwork.get 的 executablePath 不是有效路径", ex);
        }
    }

    /// <summary>
    /// 优先中文变体（界面为中文时），其次基准英文图；中文图缺失时也允许英文图兜底。
    /// Steam 的 librarycache 属于客户端主目录，但保留逐库查找以兼容自定义缓存布局。
    /// </summary>
    private static string? FindHeroPath(int appId, string? locale)
    {
        var names = new List<string>(2);
        if (locale?.StartsWith("zh", StringComparison.OrdinalIgnoreCase) == true)
        {
            names.Add(HeroChineseFileName);
        }

        names.Add(HeroFileName);
        if (!names.Contains(HeroChineseFileName, StringComparer.OrdinalIgnoreCase))
        {
            names.Add(HeroChineseFileName);
        }

        var appIdText = appId.ToString(CultureInfo.InvariantCulture);
        foreach (var library in SteamLibrary.Libraries())
        {
            var cacheDir = Path.Combine(library, "appcache", "librarycache", appIdText);
            foreach (var name in names)
            {
                var path = Path.Combine(cacheDir, name);
                if (File.Exists(path)) return path;
            }
        }

        return null;
    }

    private static string? TryReadDataUrl(string path)
    {
        try
        {
            var info = new FileInfo(path);
            if (info.Length <= 0 || info.Length > MaxArtworkBytes) return null;

            var bytes = File.ReadAllBytes(path);
            var mime = Path.GetExtension(path).ToLowerInvariant() switch
            {
                ".png" => "image/png",
                ".webp" => "image/webp",
                _ => "image/jpeg",
            };
            return $"data:{mime};base64,{Convert.ToBase64String(bytes)}";
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException
                                       or System.Security.SecurityException)
        {
            return null;
        }
    }
}
