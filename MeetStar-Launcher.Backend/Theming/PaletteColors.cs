using System.Windows.Media;

namespace MeetStar_Launcher.Backend.Theming;

/// <summary>
/// 一套明暗档的原始色值。字段与 <c>Themes/Palette.cs</c> 的键一一对应，
/// 数值取自原前端 <c>styles/tokens.css</c> 的 <c>:root</c> 与 <c>html[data-theme='dark']</c>。
/// </summary>
internal sealed record PaletteColors
{
    public required Color Canvas { get; init; }

    public required Color CanvasAlt { get; init; }

    public required Color PaneSolid { get; init; }

    public required Color Raised { get; init; }

    public required Color Ink { get; init; }

    public required Color Ink2 { get; init; }

    public required Color Ink3 { get; init; }

    public required Color Accent { get; init; }

    public required Color AccentText { get; init; }

    public required Color AccentSolid { get; init; }

    public required Color AccentSolidHover { get; init; }

    public required Color AccentSolidPressed { get; init; }

    public required Color Success { get; init; }

    public required Color Danger { get; init; }

    /// <summary>面底色（卡片、按钮的静止面）。深色档是白色低透明度，不是黑。</summary>
    public required Color Face { get; init; }

    public required Color FaceHover { get; init; }

    public required Color FaceActive { get; init; }

    public required Color FaceSunken { get; init; }

    public required Color Line { get; init; }

    public required Color LineStrong { get; init; }

    public required Color LineTop { get; init; }

    /// <summary>侧栏 / 标题栏的面：带 alpha，让窗口背板透上来。</summary>
    public required Color PaneTint { get; init; }

    public required Color PaneStrongTint { get; init; }

    public required Color PopTint { get; init; }

    public required Color Scrim { get; init; }

    public required Color TextOnBackdrop { get; init; }

    public required Color GridLine { get; init; }

    public required double GridMajorOpacity { get; init; }

    public required double GridMinorOpacity { get; init; }

    public required double GridFineOpacity { get; init; }

    /// <summary>窗口按钮的固定色：跟随 Windows，不参与明暗主题。</summary>
    public static Color WinClose => Color.FromRgb(0xC4, 0x2B, 0x1C);

    public static Color WinCloseActive => Color.FromRgb(0xB0, 0x26, 0x18);

    public static PaletteColors Light { get; } = new()
    {
        Canvas = Hex("#E3E7EE"),
        CanvasAlt = Hex("#EEF1F6"),
        PaneSolid = Hex("#F8FAFD"),
        Raised = Hex("#FBFCFE"),
        Ink = Hex("#121821"),
        Ink2 = Hex("#4D5764"),
        Ink3 = Hex("#78828F"),
        Accent = Hex("#8E8CD8"),
        AccentText = Hex("#514DB3"),
        AccentSolid = Hex("#8E8CD8"),
        AccentSolidHover = Hex("#9E9CE2"),
        AccentSolidPressed = Hex("#6F6CC0"),
        Success = Hex("#1F8F55"),
        Danger = Hex("#C33A2C"),
        Face = Argb(0x8C, 0xFF, 0xFF, 0xFF),
        FaceHover = Argb(0xD1, 0xFF, 0xFF, 0xFF),
        FaceActive = Argb(0xF5, 0xFF, 0xFF, 0xFF),
        FaceSunken = Argb(0x0C, 0x10, 0x18, 0x22),
        Line = Argb(0x1A, 0x10, 0x18, 0x22),
        LineStrong = Argb(0x30, 0x10, 0x18, 0x22),
        LineTop = Argb(0xD9, 0xFF, 0xFF, 0xFF),
        PaneTint = Argb(0xA8, 0xFC, 0xFD, 0xFF),
        PaneStrongTint = Argb(0xD6, 0xFC, 0xFD, 0xFF),
        PopTint = Argb(0xE6, 0xFB, 0xFC, 0xFE),
        Scrim = Argb(0x5C, 0x14, 0x1A, 0x24),
        TextOnBackdrop = Colors.White,
        GridLine = Hex("#121821"),
        GridMajorOpacity = 0.07,
        GridMinorOpacity = 0.04,
        GridFineOpacity = 0.05,
    };

    public static PaletteColors Dark { get; } = new()
    {
        Canvas = Hex("#0A0D12"),
        CanvasAlt = Hex("#101419"),
        PaneSolid = Hex("#12171E"),
        Raised = Hex("#1A2029"),
        Ink = Hex("#E9EDF4"),
        Ink2 = Hex("#9AA4B3"),
        Ink3 = Hex("#6C7684"),
        Accent = Hex("#A5A3E8"),
        AccentText = Hex("#B9B7F2"),
        AccentSolid = Hex("#8C8BC5"),
        AccentSolidHover = Hex("#9593D1"),
        AccentSolidPressed = Hex("#7C7AAE"),
        Success = Hex("#4EC98A"),
        Danger = Hex("#E0574A"),
        Face = Argb(0x0F, 0xFF, 0xFF, 0xFF),
        FaceHover = Argb(0x18, 0xFF, 0xFF, 0xFF),
        FaceActive = Argb(0x22, 0xFF, 0xFF, 0xFF),
        FaceSunken = Argb(0x38, 0x00, 0x00, 0x00),
        Line = Argb(0x13, 0xFF, 0xFF, 0xFF),
        LineStrong = Argb(0x29, 0xFF, 0xFF, 0xFF),
        LineTop = Argb(0x14, 0xFF, 0xFF, 0xFF),
        PaneTint = Argb(0x0E, 0xFF, 0xFF, 0xFF),
        PaneStrongTint = Argb(0x13, 0xFF, 0xFF, 0xFF),
        PopTint = Argb(0xE6, 0x1A, 0x20, 0x29),
        Scrim = Argb(0x80, 0x06, 0x08, 0x0C),
        TextOnBackdrop = Colors.White,
        GridLine = Colors.White,
        GridMajorOpacity = 0.06,
        GridMinorOpacity = 0.035,
        GridFineOpacity = 0.04,
    };

    private static Color Hex(string value) => (Color)ColorConverter.ConvertFromString(value);

    private static Color Argb(byte a, byte r, byte g, byte b) => Color.FromArgb(a, r, g, b);
}
