using System.Globalization;
using System.Windows.Media;

namespace MeetStar_Launcher.Backend.Theming;

/// <summary>
/// 由用户选的主色派生整组强调色。移植自原前端 <c>src/theme.ts</c> 的 <c>accentTokens</c>，
/// 数值与判定阈值保持一致，换算法必须同时确认两边的对比度结果。
/// </summary>
internal static class AccentDerivation
{
    /// <summary>设置里表示「用内置紫罗兰」的取值，不写具体色</summary>
    internal const string DefaultChoice = "default";

    private static readonly Color White = Color.FromRgb(255, 255, 255);
    private static readonly Color Black = Color.FromRgb(0, 0, 0);
    private static readonly Color DarkInk = Color.FromRgb(0x14, 0x11, 0x3D);

    /// <summary>
    /// 六位十六进制（含前导 #）原样接受，其余一律回落到 <see cref="DefaultChoice"/>。
    /// 大小写不敏感，输出统一小写。
    /// </summary>
    internal static string NormalizeChoice(string? value)
    {
        var trimmed = value?.Trim().ToLowerInvariant();
        if (trimmed is null || trimmed.Length != 7 || trimmed[0] != '#')
        {
            return DefaultChoice;
        }

        for (var index = 1; index < trimmed.Length; index++)
        {
            var c = trimmed[index];
            var isHex = c is >= '0' and <= '9' or >= 'a' and <= 'f';
            if (!isHex) return DefaultChoice;
        }

        return trimmed;
    }

    /// <summary>
    /// 派生出强调色的各档取值。主色当作文字色用在选中态上，浅色画布要压暗、深色画布要提亮，
    /// 所以文字色单独算到 4.6:1；按钮底色另走 Solid 一档，白字底至少 3:1。
    /// </summary>
    internal static AccentPalette Derive(bool dark, string choice)
    {
        var normalized = NormalizeChoice(choice);
        if (normalized == DefaultChoice)
        {
            return dark ? AccentPalette.DarkDefault : AccentPalette.LightDefault;
        }

        var baseColor = ParseHex(normalized);
        if (baseColor is null)
        {
            return dark ? AccentPalette.DarkDefault : AccentPalette.LightDefault;
        }

        var canvas = dark ? PaletteColors.Dark.Canvas : PaletteColors.Light.Canvas;
        var accent = dark ? Mix(baseColor.Value, White, 0.12) : baseColor.Value;
        var accentText = EnsureContrast(accent, canvas, 4.6, dark ? Toward.Light : Toward.Dark);
        var ink = ReadableInk(accent);
        var solid = SolidAccent(accent, ink);

        return new AccentPalette
        {
            Accent = accent,
            AccentHover = Mix(accent, White, dark ? 0.10 : 0.09),
            AccentPressed = Mix(accent, Black, dark ? 0.10 : 0.12),
            AccentText = accentText,
            AccentSoft = WithAlpha(accent, dark ? (byte)0x29 : (byte)0x24),
            AccentBorderHover = WithAlpha(accent, 0x8C),
            AccentSolid = solid,
            AccentSolidHover = Mix(solid, White, dark ? 0.08 : 0.09),
            AccentSolidPressed = Mix(solid, Black, 0.12),
            AccentInk = ink,
        };
    }

    /// <summary>
    /// 主色块上的字色：按底色明度分流，不按对比度取最大值。
    /// 中深色底上白字更自然；浅黄、浅粉这类底色用白字会糊掉，自动转深墨。
    /// </summary>
    internal static Color ReadableInk(Color color) => Luminance(color) <= 0.5 ? White : DarkInk;

    /// <summary>主按钮底色：白字时压到至少 3:1，浅色底保留原色给深墨字。</summary>
    private static Color SolidAccent(Color accent, Color ink)
    {
        if (ink != White) return accent;

        var solid = accent;
        for (var step = 0; step < 10 && Contrast(White, solid) < 3; step++)
        {
            solid = Mix(solid, Black, 0.07);
        }

        return solid;
    }

    /// <summary>供设置页的对比度校验用；无法解析的输入返回 1。</summary>
    internal static double Contrast(Color first, Color second)
    {
        var a = Luminance(first);
        var b = Luminance(second);
        return (Math.Max(a, b) + 0.05) / (Math.Min(a, b) + 0.05);
    }

    private static Color EnsureContrast(Color from, Color against, double target, Toward toward)
    {
        var goal = toward == Toward.Light ? White : Black;
        var result = from;
        for (var step = 0; step < 24 && Contrast(result, against) < target; step++)
        {
            result = Mix(result, goal, 0.07);
        }

        return result;
    }

    private static Color Mix(Color from, Color to, double ratio)
    {
        var t = Math.Clamp(ratio, 0, 1);
        return Color.FromRgb(
            (byte)Math.Round(from.R + (to.R - from.R) * t),
            (byte)Math.Round(from.G + (to.G - from.G) * t),
            (byte)Math.Round(from.B + (to.B - from.B) * t));
    }

    private static Color WithAlpha(Color color, byte alpha) =>
        Color.FromArgb(alpha, color.R, color.G, color.B);

    private static double Luminance(Color color)
    {
        var channel = (double value) =>
        {
            var c = value / 255d;
            return c <= 0.04045 ? c / 12.92 : Math.Pow((c + 0.055) / 1.055, 2.4);
        };

        return 0.2126 * channel(color.R) + 0.7152 * channel(color.G) + 0.0722 * channel(color.B);
    }

    private static Color? ParseHex(string value)
    {
        if (value.Length != 7 || value[0] != '#') return null;

        if (!int.TryParse(value.AsSpan(1), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var packed))
        {
            return null;
        }

        return Color.FromRgb((byte)((packed >> 16) & 0xFF), (byte)((packed >> 8) & 0xFF), (byte)(packed & 0xFF));
    }

    private enum Toward
    {
        Light,
        Dark,
    }
}

/// <summary>一套强调色。字段名与 XAML 资源键的后缀一致。</summary>
internal sealed record AccentPalette
{
    public required Color Accent { get; init; }

    public required Color AccentHover { get; init; }

    public required Color AccentPressed { get; init; }

    public required Color AccentText { get; init; }

    public required Color AccentSoft { get; init; }

    public required Color AccentBorderHover { get; init; }

    public required Color AccentSolid { get; init; }

    public required Color AccentSolidHover { get; init; }

    public required Color AccentSolidPressed { get; init; }

    public required Color AccentInk { get; init; }

    internal static AccentPalette LightDefault { get; } = new()
    {
        Accent = PaletteColors.Light.Accent,
        AccentHover = Color.FromRgb(0x9E, 0x9C, 0xE2),
        AccentPressed = Color.FromRgb(0x6F, 0x6C, 0xC0),
        AccentText = PaletteColors.Light.AccentText,
        AccentSoft = Color.FromArgb(0x24, 0x8E, 0x8C, 0xD8),
        AccentBorderHover = Color.FromArgb(0x8C, 0x8E, 0x8C, 0xD8),
        AccentSolid = PaletteColors.Light.AccentSolid,
        AccentSolidHover = PaletteColors.Light.AccentSolidHover,
        AccentSolidPressed = PaletteColors.Light.AccentSolidPressed,
        AccentInk = Colors.White,
    };

    internal static AccentPalette DarkDefault { get; } = new()
    {
        Accent = PaletteColors.Dark.Accent,
        AccentHover = Color.FromRgb(0xB3, 0xB1, 0xF0),
        AccentPressed = Color.FromRgb(0x8A, 0x87, 0xD4),
        AccentText = PaletteColors.Dark.AccentText,
        AccentSoft = Color.FromArgb(0x29, 0xA5, 0xA3, 0xE8),
        AccentBorderHover = Color.FromArgb(0x8C, 0xA5, 0xA3, 0xE8),
        AccentSolid = PaletteColors.Dark.AccentSolid,
        AccentSolidHover = PaletteColors.Dark.AccentSolidHover,
        AccentSolidPressed = PaletteColors.Dark.AccentSolidPressed,
        AccentInk = Colors.White,
    };
}
