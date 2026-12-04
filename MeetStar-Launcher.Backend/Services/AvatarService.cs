using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Media.Imaging;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>
/// 账户头像取 Cravatar（https://cravatar.com/developer/api/）：把邮箱规范化后取 MD5 拼进路径。
///
/// 规范化是三步：去首尾空格 → 全部小写 → MD5。少任何一步都会算出不存在的哈希，
/// 表现是所有人都拿到默认图。哈希发给第三方是这套服务的固有代价，只发摘要不发地址。
/// <c>d=404</c> 是刻意的：不给 d 时 Cravatar 会给每个未注册邮箱随机生成几何图，
/// 界面会拿一张随机怪图当头像；返回 404 让图片加载失败，回退到首字母。
/// </summary>
public static class AvatarService
{
    private const string AvatarOrigin = "https://cravatar.com/avatar/";

    /// <summary>Cravatar 接受的尺寸范围；超出后它自己会夹取，这里先夹好免得发出无意义的请求。</summary>
    private const int MinSize = 1;
    private const int MaxSize = 2048;

    /// <summary>
    /// 邮箱为空（未登录、模块缺席、资料没拿到）时返回 null，调用方据此显示首字母或图标，
    /// 不发请求。打码邮箱（<c>kxx*****@q*.com</c>）一律当作没有邮箱：
    /// Cravatar 只认完整地址算出的哈希，拿打码串去算只会永远 404，还把这一串打码串的摘要发给第三方。
    /// </summary>
    public static Uri? Resolve(string? email, double size)
    {
        var address = (email ?? string.Empty).Trim().ToLowerInvariant();
        if (address.Length == 0 || address.Contains('*', StringComparison.Ordinal)) return null;

        var clamped = (int)Math.Clamp(Math.Round(size), MinSize, MaxSize);

        // 2x：20px 的头像在 150% 缩放的屏幕上用原尺寸请求会糊
        var scale = clamped * 2;
        return new Uri($"{AvatarOrigin}{Md5Hex(address)}?s={Math.Min(scale, MaxSize)}&d=404");
    }

    /// <summary>小写十六进制的 MD5。用框架自带实现，不引第三方包。</summary>
    private static string Md5Hex(string text)
    {
        var bytes = MD5.HashData(Encoding.UTF8.GetBytes(text));
        return Convert.ToHexStringLower(bytes);
    }

    /// <summary>
    /// 从本机文件读一张图并冻结。图标、封面、壁纸都走这里：
    /// 冻结之后可以跨线程与跨控件共享，也免掉每次绘制时的像素拷贝。
    /// 读不到或格式不支持时返回 null，由调用方回退。
    /// </summary>
    public static BitmapImage? TryLoadImage(string? path)
    {
        if (string.IsNullOrWhiteSpace(path)) return null;

        try
        {
            if (!File.Exists(path)) return null;

            var image = new BitmapImage();
            image.BeginInit();
            // OnLoad + 立即 Clone：文件句柄要立刻放掉，否则用户换图后会锁住原文件
            image.CacheOption = BitmapCacheOption.OnLoad;
            image.CreateOptions = BitmapCreateOptions.IgnoreImageCache;
            image.UriSource = new Uri(Path.GetFullPath(path));
            image.EndInit();
            image.Freeze();
            return image;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException
                                       or NotSupportedException or UriFormatException
                                       or ArgumentException or System.Security.SecurityException)
        {
            return null;
        }
    }

    /// <summary>从字节流解码一张图并冻结。Steam 库背景图走这里。</summary>
    public static BitmapImage? TryDecodeImage(byte[] bytes)
    {
        if (bytes.Length == 0) return null;

        try
        {
            using var stream = new MemoryStream(bytes, writable: false);
            var image = new BitmapImage();
            image.BeginInit();
            image.CacheOption = BitmapCacheOption.OnLoad;
            image.StreamSource = stream;
            image.EndInit();
            image.Freeze();
            return image;
        }
        catch (Exception ex) when (ex is NotSupportedException or ArgumentException or IOException)
        {
            return null;
        }
    }
}
