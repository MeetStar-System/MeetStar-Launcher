using System.Globalization;
using System.Windows.Media.Imaging;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>
/// 读取 Steam 客户端缓存的库背景图（librarycache 下的 library_hero）。
/// 背景图属于 Steam 客户端资源，不在游戏安装目录里；只按 manifest 反查 AppId 后读缓存，
/// 不接受界面传入任意文件路径。
/// </summary>
public class SteamArtworkService
{
    /// <summary>单张背景图上限；实际 hero 约 200–300 KB，上限只用于挡住异常大文件。</summary>
    private const long MaxArtworkBytes = 8 * 1024 * 1024;

    private const string HeroFileName = "library_hero.jpg";
    private const string HeroChineseFileName = "library_hero_schinese.jpg";

    /// <summary>
    /// 按可执行文件路径找到 Steam AppId，再返回对应的 hero 图。
    /// 找不到 Steam 库、AppId 或图片时返回 null，由界面回退到封面。
    /// 一张 hero 图会被反复取用（切游戏、切语言），解码结果按 AppId + 语言缓存。
    /// </summary>
    public BitmapImage? GetArtwork(string executablePath, string? locale)
    {
        var fullPath = NormalizeExecutablePath(executablePath);
        var appId = SteamLibrary.ResolveAppId(fullPath);
        if (appId <= 0) return null;

        var chinese = locale?.StartsWith("zh", StringComparison.OrdinalIgnoreCase) == true;
        var key = $"{appId}|{chinese}";

        if (Cache.TryGetValue(key, out var cached)) return cached;

        var heroPath = FindHeroPath(appId, chinese);
        var image = heroPath is null ? null : TryLoad(heroPath);

        // 只缓存命中与非命中：磁盘 IO 失败下次还可能成功，但那条路径极少见，
        // 记下来也能避免反复扫库
        if (Cache.Count > 32) Cache.Clear();
        Cache[key] = image;
        return image;
    }

    private static readonly Dictionary<string, BitmapImage?> Cache = new(StringComparer.Ordinal);

    /// <summary>界面输入不可信：拒绝相对路径、空串与异常长路径，并统一成绝对路径。</summary>
    private static string NormalizeExecutablePath(string executablePath)
    {
        if (string.IsNullOrWhiteSpace(executablePath) || executablePath.Length > 32768)
        {
            throw new ArgumentException("artwork 的 executablePath 必须是非空绝对路径");
        }

        if (!Path.IsPathFullyQualified(executablePath))
        {
            throw new ArgumentException("artwork 的 executablePath 必须是绝对路径");
        }

        try
        {
            return Path.GetFullPath(executablePath);
        }
        catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException
                                       or IOException or UnauthorizedAccessException or System.Security.SecurityException)
        {
            throw new ArgumentException("artwork 的 executablePath 不是有效路径", ex);
        }
    }

    /// <summary>
    /// 优先中文变体（界面为中文时），其次基准英文图；中文图缺失时也允许英文图兜底。
    /// Steam 的 librarycache 属于客户端主目录，但保留逐库查找以兼容自定义缓存布局。
    /// </summary>
    private static string? FindHeroPath(int appId, bool preferChinese)
    {
        var names = new List<string>(2);
        if (preferChinese)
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

    /// <summary>解码成冻结的位图。超大或损坏的文件返回 null，界面回退封面。</summary>
    private static BitmapImage? TryLoad(string path)
    {
        try
        {
            var info = new FileInfo(path);
            if (info.Length <= 0 || info.Length > MaxArtworkBytes) return null;

            return AvatarService.TryLoadImage(path);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException
                                       or System.Security.SecurityException)
        {
            return null;
        }
    }
}
