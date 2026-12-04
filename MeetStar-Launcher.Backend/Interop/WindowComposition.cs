using System.Runtime.InteropServices;

namespace MeetStar_Launcher.Backend.Interop;

/// <summary>
/// 经典窗口合成材质：<c>SetWindowCompositionAttribute</c> 的 ACCENT_ENABLE_ACRYLICBLURBEHIND 一档。
///
/// 这是本机唯一实测能让「WPF 窗口真的透出桌面并被模糊」的通路：
/// DWM 的 DWMWA_SYSTEMBACKDROP_TYPE 会返回 hr=0，但客户区仍是不透明色块
/// （见 .workbuddy/design/wpf-migration/README.md 的变体对照表）。
/// 前提是窗口本身是分层窗口（AllowsTransparency=true），非分层窗口调用后得到纯白。
/// </summary>
internal static partial class WindowComposition
{
    private const int WCA_ACCENT_POLICY = 19;

    private const int ACCENT_ENABLE_BLURBEHIND = 3;
    private const int ACCENT_ENABLE_ACRYLICBLURBEHIND = 4;

    /// <summary>让材质铺满整个客户区，而不是只作用于边框一圈。</summary>
    private const int AccentFlagWholeWindow = 2;

    internal static bool EnableAcrylic(IntPtr hwnd, byte alpha, byte red, byte green, byte blue)
    {
        // 渐变色按 ABGR 排列（Windows 侧的历史约定，不是 ARGB）
        var gradient = (alpha << 24) | (blue << 16) | (green << 8) | red;
        return Apply(hwnd, ACCENT_ENABLE_ACRYLICBLURBEHIND, gradient);
    }

    internal static void EnableBlur(IntPtr hwnd) => Apply(hwnd, ACCENT_ENABLE_BLURBEHIND, 0);

    /// <summary>撤掉材质，窗口回到完全不透明。切到实体档时调用。</summary>
    internal static void Disable(IntPtr hwnd) => Apply(hwnd, 0, 0);

    private static bool Apply(IntPtr hwnd, int state, int gradientColor)
    {
        var policy = new AccentPolicy
        {
            AccentState = state,
            AccentFlags = state == 0 ? 0 : AccentFlagWholeWindow,
            GradientColor = gradientColor,
            AnimationId = 0,
        };

        var size = Marshal.SizeOf<AccentPolicy>();
        var buffer = Marshal.AllocHGlobal(size);
        try
        {
            Marshal.StructureToPtr(policy, buffer, false);
            var data = new WindowCompositionAttributeData
            {
                Attribute = WCA_ACCENT_POLICY,
                Data = buffer,
                SizeOfData = size,
            };

            return SetWindowCompositionAttribute(hwnd, ref data) != 0;
        }
        catch (DllNotFoundException)
        {
            // Win7 之前没有这个导出；窗口退回实色
            return false;
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
    }

    [LibraryImport("user32.dll")]
    private static partial int SetWindowCompositionAttribute(
        IntPtr hwnd, ref WindowCompositionAttributeData data);

    [StructLayout(LayoutKind.Sequential)]
    private struct AccentPolicy
    {
        public int AccentState;
        public int AccentFlags;
        public int GradientColor;
        public int AnimationId;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WindowCompositionAttributeData
    {
        public int Attribute;
        public IntPtr Data;
        public int SizeOfData;
    }
}
