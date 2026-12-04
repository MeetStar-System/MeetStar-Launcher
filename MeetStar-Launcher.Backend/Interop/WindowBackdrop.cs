using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;

namespace MeetStar_Launcher.Backend.Interop;

/// <summary>
/// 窗口背板与窗口装饰的 Win32 调用。数值取自 dwmapi.h / uxtheme 的公开常量，
/// 全部按 int 传递：DWM 的属性值都是 32 位整数，用结构体只会多一层封送。
/// </summary>
internal static partial class WindowBackdrop
{
    // DWM 窗口属性
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
    private const int DWMWA_BORDER_COLOR = 34;
    private const int DWMWA_SYSTEMBACKDROP_TYPE = 38;

    private const int DWMWCP_ROUND = 2;

    // DWMWA_BORDER_COLOR 的「无描边」哨兵值
    private const int BorderColorNone = unchecked((int)0xFFFFFFFE);

    /// <summary>
    /// 把整窗做成玻璃面：只有边框延伸到整个客户区，系统背板才画在客户区之下。
    /// 1px 的边框只够恢复缩放命中区，背板会被客户区挡住——这里要的是 -1 的「整张玻璃」。
    /// </summary>
    [LibraryImport("dwmapi.dll")]
    private static partial int DwmExtendFrameIntoClientArea(IntPtr hwnd, ref Margins margins);

    [LibraryImport("dwmapi.dll")]
    private static partial int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    /// <summary>
    /// 关掉窗口的系统描边与圆角，改成自绘：两档窗口形态共用一套窗口外框。
    /// 系统描边在透明档会画出一圈实色边，在实体档会与自绘圆角错位，两处都要去。
    /// </summary>
    [LibraryImport("dwmapi.dll")]
    private static partial int DwmSetWindowAttribute(IntPtr hwnd, int attribute, IntPtr value, int size);

    /// <summary>
    /// 通知 DWM 客户区是逐像素透明的。只在透明档需要；实体档留默认值让系统按不透明合成，
    /// 这也是实体档能保住 ClearType 的原因。
    /// </summary>
    internal static void SetTransparentComposition(IntPtr hwnd, bool transparent)
    {
        var source = HwndSource.FromHwnd(hwnd);
        if (source?.CompositionTarget is null) return;

        source.CompositionTarget.BackgroundColor = transparent ? Colors.Transparent : Color.FromRgb(0, 0, 0);
    }

    /// <summary>
    /// 圆角 + 无描边。Windows 11 起由 DWM 直接给窗口圆角，角外像素透出桌面；
    /// 自绘无边框窗口没有这个设置四个角就是直角。老系统上调用失败，DWM 忽略即可。
    /// </summary>
    internal static void ApplyShape(IntPtr hwnd)
    {
        var preference = DWMWCP_ROUND;
        _ = DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ref preference, sizeof(int));

        var none = BorderColorNone;
        _ = DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, ref none, sizeof(int));
    }

    /// <summary>窗口明暗交给 DWM：它决定阴影与标题按钮的采样亮度。</summary>
    internal static void ApplyDarkMode(IntPtr hwnd, bool dark)
    {
        var value = dark ? 1 : 0;
        _ = DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref value, sizeof(int));
    }

    /// <summary>
    /// 尝试挂系统背板（Mica / Acrylic）。
    /// 这条路在本机的实测结论是「客户区不生效」：所有调用返回 hr=0，但客户区始终不透明，
    /// 只有窗口框架的颜色会变。因此界面默认走 <see cref="ApplyAcrylicComposition"/>，
    /// 这里保留给「系统背板可用」的机器做快速试探。
    /// </summary>
    internal static bool TrySystemBackdrop(IntPtr hwnd, bool acrylic)
    {
        var margins = new Margins(-1, -1, -1, -1);
        if (DwmExtendFrameIntoClientArea(hwnd, ref margins) != 0) return false;

        // 3 = DWMSBT_TRANSIENTWINDOW（Acrylic），2 = DWMSBT_MAINWINDOW（Mica）
        var type = acrylic ? 3 : 2;
        return DwmSetWindowAttribute(hwnd, DWMWA_SYSTEMBACKDROP_TYPE, ref type, sizeof(int)) == 0;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Margins(int left, int right, int top, int bottom)
    {
        public int Left = left;
        public int Right = right;
        public int Top = top;
        public int Bottom = bottom;
    }
}
