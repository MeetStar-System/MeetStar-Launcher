using System.Windows.Media.Imaging;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>
/// 游戏封面。图片在构建期打进程序集（<c>Assets/covers/*.jpg</c>），文件名是标题的 slug。
/// slug 规则必须与 <c>scripts/prepare-covers.ps1</c> 一致（小写、非字母数字折成 -），
/// 否则匹配不上；没有封面的游戏回退到首字母徽标，调用方拿到 null 自己处理。
/// </summary>
public static class CoverService
{
    private const string Prefix = "covers/";

    /// <summary>slug → 资源全名。类型初始化时枚举一次，之后只查表。</summary>
    private static readonly Dictionary<string, string> Resources = BuildIndex();

    /// <summary>已解码的封面。条目数就是封面数（81 张，合计约 2 MB），全留在内存里没有代价。</summary>
    private static readonly Dictionary<string, BitmapImage?> Cache = new(StringComparer.Ordinal);

    private static readonly Lock Gate = new();

    /// <summary>封面图；目录里没有这张图时返回 null。</summary>
    public static BitmapImage? For(string? title)
    {
        if (string.IsNullOrWhiteSpace(title)) return null;

        var slug = Slug(title);
        var hit = Load(slug);
        if (hit is not null) return hit;

        // Steam 的显示名常带版本后缀（"Hearts of Iron IV: Cadet Edition"），再按主标题试一次
        var colon = title.IndexOf(':', StringComparison.Ordinal);
        return colon > 0 ? Load(Slug(title[..colon])) : null;
    }

    /// <summary>标题归一化成文件名。规则与生成脚本一致：小写、非字母数字折成 -、去首尾 -。</summary>
    internal static string Slug(string title)
    {
        var builder = new System.Text.StringBuilder(title.Length);
        var pendingDash = false;

        foreach (var c in title.ToLowerInvariant())
        {
            if (c is >= 'a' and <= 'z' or >= '0' and <= '9')
            {
                if (pendingDash && builder.Length > 0) builder.Append('-');
                pendingDash = false;
                builder.Append(c);
            }
            else
            {
                pendingDash = true;
            }
        }

        return builder.ToString();
    }

    private static BitmapImage? Load(string slug)
    {
        if (slug.Length == 0) return null;

        lock (Gate)
        {
            if (Cache.TryGetValue(slug, out var cached)) return cached;

            BitmapImage? image = null;
            if (Resources.TryGetValue(slug, out var resource))
            {
                try
                {
                    using var stream = typeof(CoverService).Assembly.GetManifestResourceStream(resource);
                    if (stream is not null)
                    {
                        image = new BitmapImage();
                        image.BeginInit();
                        image.CacheOption = BitmapCacheOption.OnLoad;
                        image.StreamSource = stream;
                        image.EndInit();
                        image.Freeze();
                    }
                }
                catch (Exception ex) when (ex is NotSupportedException or ArgumentException or IOException)
                {
                    // 单张封面解码失败只丢这一张，界面回退首字母
                    image = null;
                }
            }

            Cache[slug] = image;
            return image;
        }
    }

    private static Dictionary<string, string> BuildIndex()
    {
        var index = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var name in typeof(CoverService).Assembly.GetManifestResourceNames())
        {
            // MSBuild 的 LogicalName 写的是 covers\...，而资源名里的分隔符由
            // 生成工具原样保留；统一折成正斜杠再比对前缀，避免依赖构建机路径风格
            var normalized = name.Replace('\\', '/');
            if (!normalized.StartsWith(Prefix, StringComparison.Ordinal)) continue;
            if (!normalized.EndsWith(".jpg", StringComparison.OrdinalIgnoreCase)) continue;

            var file = normalized[Prefix.Length..];
            var slug = file[..^".jpg".Length];
            index[slug] = name;
        }

        return index;
    }
}
