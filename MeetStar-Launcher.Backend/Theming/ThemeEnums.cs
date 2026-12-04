namespace MeetStar_Launcher.Backend.Theming;

/// <summary>界面明暗。深色档同时影响 DWM 背板的采样亮度与整套色板。</summary>
public enum AppTheme
{
    Light,
    Dark,
}

/// <summary>
/// 材质档位：只决定「面的不透明度 + 背景模糊强度」，不改布局、不改文字色。
/// 与窗口透明档位正交——实体材质在透明窗口下也是实色面。
/// </summary>
public enum MaterialKind
{
    /// <summary>亚克力：面最透，模糊最浅。</summary>
    Acrylic,

    /// <summary>磨砂：面更实，模糊更厚。</summary>
    Frosted,

    /// <summary>实体：面完全不透明，关掉背景模糊。</summary>
    Solid,
}

/// <summary>
/// 窗口本身的透明形态。这条设置只有本机 WPF 实现才有：
/// 透明档透出桌面（系统合成层的亚克力），实体档在进程内画底图并保留 ClearType 锐度。
/// </summary>
public enum WindowSurface
{
    /// <summary>透出桌面：分层窗口 + 亚克力模糊，代价是文字抗锯齿退化为灰度。</summary>
    Transparent,

    /// <summary>不透明圆角：窗口自绘底图，文字保持 ClearType 锐利。</summary>
    Opaque,
}

/// <summary>窗口底图档位：留空、内置网格，或用户选的一张本机图片。</summary>
public enum BackgroundKind
{
    None,
    Grid,
    Image,
}

internal static class ThemeEnumNames
{
    internal static AppTheme ParseTheme(string? value) =>
        string.Equals(value, "dark", StringComparison.OrdinalIgnoreCase) ? AppTheme.Dark : AppTheme.Light;

    internal static string ToName(this AppTheme mode) => mode == AppTheme.Dark ? "dark" : "light";

    internal static MaterialKind ParseMaterial(string? value) => value?.ToLowerInvariant() switch
    {
        "frosted" => MaterialKind.Frosted,
        "solid" => MaterialKind.Solid,
        _ => MaterialKind.Acrylic,
    };

    internal static string ToName(this MaterialKind kind) => kind switch
    {
        MaterialKind.Frosted => "frosted",
        MaterialKind.Solid => "solid",
        _ => "acrylic",
    };

    internal static WindowSurface ParseSurface(string? value) =>
        string.Equals(value, "opaque", StringComparison.OrdinalIgnoreCase)
            ? WindowSurface.Opaque
            : WindowSurface.Transparent;

    internal static string ToName(this WindowSurface surface) =>
        surface == WindowSurface.Opaque ? "opaque" : "transparent";

    internal static BackgroundKind ParseBackground(string? value) => value?.ToLowerInvariant() switch
    {
        "none" => BackgroundKind.None,
        "image" => BackgroundKind.Image,
        _ => BackgroundKind.Grid,
    };

    internal static string ToName(this BackgroundKind kind) => kind switch
    {
        BackgroundKind.None => "none",
        BackgroundKind.Image => "image",
        _ => "grid",
    };
}
