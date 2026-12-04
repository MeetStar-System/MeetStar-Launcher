using System.Windows;
using System.Windows.Media;
using MeetStar_Launcher.Backend.Models;

namespace MeetStar_Launcher.Backend.Theming;

/// <summary>
/// 把一套调色板算成 WPF 资源并写进 <see cref="Application.Resources"/>。
///
/// 为什么是写入而不是 ResourceDictionary 文件：
/// 强调色由用户输入派生、窗口透明度由「材质 × 透明档位」组合决定，两者都是运行时值，
/// XAML 里写不出组合表。资源键保持稳定，界面用 {DynamicResource} 取，
/// 切换时整窗重取，不需要重建控件。
/// </summary>
internal static class ThemeApplicator
{
    private static readonly string[] BrushKeys =
    [
        "Brush.Canvas", "Brush.CanvasAlt", "Brush.PaneSolid", "Brush.Raised",
        "Brush.Ink", "Brush.Ink2", "Brush.Ink3", "Brush.InkOnAccent",
        "Brush.Accent", "Brush.AccentText", "Brush.AccentSoft", "Brush.AccentSolid",
        "Brush.AccentSolidHover", "Brush.AccentSolidPressed",
        "Brush.Success", "Brush.Danger",
        "Brush.Face", "Brush.FaceHover", "Brush.FaceActive", "Brush.FaceSunken",
        "Brush.Line", "Brush.LineStrong", "Brush.LineTop",
        "Brush.PaneFill", "Brush.PaneFillStrong", "Brush.PopFill", "Brush.Scrim",
        "Brush.TextOnBackdrop", "Brush.WinClose", "Brush.WinCloseActive",
        "Brush.WindowFill", "Brush.GridLine", "Brush.AccentInkDivider",
        "Color.Shadow",
    ];

    /// <summary>
    /// 按当前的明暗、强调色、材质与窗口透明档重算全部颜色资源。
    /// 返回值是这一轮实际生效的窗口底色（供窗口本体设置 Background）。
    /// </summary>
    internal static Color Apply(AppearanceSettings settings)
    {
        var dark = ThemeEnumNames.ParseTheme(settings.Theme) == AppTheme.Dark;
        var palette = dark ? PaletteColors.Dark : PaletteColors.Light;
        var accent = AccentDerivation.Derive(dark, settings.Accent);
        var material = ThemeEnumNames.ParseMaterial(settings.Material);
        var surface = ThemeEnumNames.ParseSurface(settings.Surface);
        var background = ThemeEnumNames.ParseBackground(settings.BackgroundKind);

        var resources = Application.Current.Resources;

        // 先清旧刷子：切换若干次后不留无用资源。只清自己写的键，不动主题里的样式
        foreach (var key in BrushKeys)
        {
            resources.Remove(key);
        }

        void Set(string key, Color color) =>
            resources[key] = Freeze(new SolidColorBrush(color));

        Set("Brush.Canvas", palette.Canvas);
        Set("Brush.CanvasAlt", palette.CanvasAlt);
        Set("Brush.PaneSolid", palette.PaneSolid);
        Set("Brush.Raised", palette.Raised);

        Set("Brush.Ink", palette.Ink);
        Set("Brush.Ink2", palette.Ink2);
        Set("Brush.Ink3", palette.Ink3);
        Set("Brush.InkOnAccent", accent.AccentInk);

        Set("Brush.Accent", accent.Accent);
        Set("Brush.AccentText", accent.AccentText);
        Set("Brush.AccentSoft", accent.AccentSoft);
        Set("Brush.AccentSolid", accent.AccentSolid);
        Set("Brush.AccentSolidHover", accent.AccentSolidHover);
        Set("Brush.AccentSolidPressed", accent.AccentSolidPressed);

        Set("Brush.Success", palette.Success);
        Set("Brush.Danger", palette.Danger);

        Set("Brush.Face", palette.Face);
        Set("Brush.FaceHover", palette.FaceHover);
        Set("Brush.FaceActive", palette.FaceActive);
        Set("Brush.FaceSunken", palette.FaceSunken);

        Set("Brush.Line", palette.Line);
        Set("Brush.LineStrong", palette.LineStrong);
        Set("Brush.LineTop", palette.LineTop);

        // 材质只改「面的不透明度」：同一套面板色，三档只是往实色靠拢的程度不同。
        // 面板必须自己撑住可读性——窗口底色可以全透明（BackgroundOpacity=0），
        // 那时面板底下什么都没有，直接拿 PaneTint 当底色等于没画，后窗的文字会透上来。
        var (paneFill, paneStrong, popFill, blurRadius) = material switch
        {
            MaterialKind.Frosted => (
                WithAlpha(Blend(palette.PaneSolid, palette.PaneTint, 0.24), 0xF0),
                WithAlpha(Blend(palette.PaneSolid, palette.PaneStrongTint, 0.12), 0xF7),
                Blend(palette.Raised, palette.PopTint, 0.12),
                38d),
            MaterialKind.Solid => (
                Opaque(palette.PaneSolid),
                Opaque(palette.PaneSolid),
                Opaque(palette.Raised),
                0d),
            _ => (
                WithAlpha(Blend(palette.PaneSolid, palette.PaneTint, 0.32), 0xE6),
                WithAlpha(Blend(palette.PaneSolid, palette.PaneStrongTint, 0.20), 0xEE),
                Opaque(Blend(palette.Raised, palette.PopTint, 0.12)),
                20d),
        };

        // 实体材质把模糊关掉：面板内的模糊层没内容可采，留着只是白付一份合成开销
        Set("Brush.PaneFill", paneFill);
        Set("Brush.PaneFillStrong", paneStrong);
        Set("Brush.PopFill", popFill);
        resources["Value.PaneBlurRadius"] = blurRadius;
        resources["Value.PaneSaturation"] = material switch
        {
            MaterialKind.Frosted => 1.8,
            MaterialKind.Solid => 1.0,
            _ => 1.5,
        };

        Set("Brush.Scrim", palette.Scrim);
        Set("Brush.TextOnBackdrop", palette.TextOnBackdrop);
        Set("Brush.WinClose", PaletteColors.WinClose);
        Set("Brush.WinCloseActive", PaletteColors.WinCloseActive);
        Set("Brush.GridLine", palette.GridLine);

        // 主色块上的分隔线：键帽左侧那条竖线。32% 的白，在实色强调底上才看得见而不过重
        Set("Brush.AccentInkDivider", Color.FromArgb(0x52, 0xFF, 0xFF, 0xFF));

        // 浮层投影的底色：浅色界面用偏冷的深蓝黑，深色界面加深，避免在暗底上留一圈灰雾。
        // 存成 Color 而不是 Brush —— DropShadowEffect.Color 要的是 Color。
        resources["Color.Shadow"] = dark
            ? Color.FromArgb(0x80, 0x00, 0x00, 0x00)
            : Color.FromArgb(0x4D, 0x10, 0x1A, 0x28);

        resources["Value.GridMajorOpacity"] = palette.GridMajorOpacity;
        resources["Value.GridMinorOpacity"] = palette.GridMinorOpacity;
        resources["Value.GridFineOpacity"] = palette.GridFineOpacity;

        // 窗口底色：只回答「窗口本身透不透」。
        //   opaque          → 实色画布（文字保持 ClearType 锐利）
        //   transparent     → 按浓度把画布色叠在桌面上；0% 时整层留空，桌面完全透出
        //   实体材质穿透明档  → 仍是实色：用户选了实体就是要不透明
        //   透明背景（none）→ 浓度接管窗口底色，网格与颗粒一起撤掉
        var windowFill = ResolveWindowFill(settings, palette, material, surface, background);
        Set("Brush.WindowFill", windowFill);

        // 背景层（网格 / 图片 / 遮罩）独立的透明度：none 档时这些层全部不可见
        resources["Value.BackdropVolume"] = background == BackgroundKind.None ? 0d : 1d;
        resources["Value.BackdropDim"] = Math.Clamp(settings.BackgroundDim, 0, 80) / 100d;
        resources["Value.BackdropBlur"] = Math.Clamp(settings.BackgroundBlur, 0, 24) * 2d;

        return windowFill;
    }

    private static Color ResolveWindowFill(
        AppearanceSettings settings,
        PaletteColors palette,
        MaterialKind material,
        WindowSurface surface,
        BackgroundKind background)
    {
        if (surface == WindowSurface.Opaque) return Opaque(palette.Canvas);
        if (material == MaterialKind.Solid && background != BackgroundKind.None) return Opaque(palette.Canvas);

        // 0% 时 alpha 归零，整层留空；100% 回到画布实色
        var opacity = Math.Clamp(settings.BackgroundOpacity, 0, 100) / 100d;
        var alpha = (byte)Math.Round(0xFF * opacity);
        return Color.FromArgb(alpha, palette.Canvas.R, palette.Canvas.G, palette.Canvas.B);
    }

    /// <summary>把带 alpha 的色调压到实色上，得到不透明的等价色。</summary>
    private static Color Blend(Color solid, Color tint, double tintWeight)
    {
        // tint 可能是白色低透明度（深色档），与 solid 混合时先还原它的实际贡献
        var a = tint.A / 255d * tintWeight;
        return Color.FromRgb(
            (byte)Math.Round(solid.R * (1 - a) + tint.R * a),
            (byte)Math.Round(solid.G * (1 - a) + tint.G * a),
            (byte)Math.Round(solid.B * (1 - a) + tint.B * a));
    }

    private static Color Opaque(Color color) => Color.FromArgb(0xFF, color.R, color.G, color.B);

    private static Color WithAlpha(Color color, byte alpha) => Color.FromArgb(alpha, color.R, color.G, color.B);

    private static SolidColorBrush Freeze(SolidColorBrush brush)
    {
        brush.Freeze();
        return brush;
    }
}
