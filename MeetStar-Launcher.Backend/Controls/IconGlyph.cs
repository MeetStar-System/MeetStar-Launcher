using System.Windows;
using System.Windows.Media;

namespace MeetStar_Launcher.Backend.Controls;

/// <summary>
/// 描边图标：按 <see cref="TablerIcons"/> 的路径画，颜色跟随 <see cref="Foreground"/>。
///
/// 用一份 Drawing 而不是多个 Path：一个图标可能有多条子路径（如齿轮的内外圈），
/// 每条都建一个 Path 会让图标在模板里变成一棵子树，而 DrawingGroup 只是一份绘制数据。
/// 几何本身在 <see cref="TablerIcons"/> 里缓存并冻结；这里每次重绘都重建画笔，
/// 因为前景色会随选中态与悬停态变化，缓存带颜色的绘制数据会让图标停在旧颜色上。
/// </summary>
public sealed class IconGlyph : FrameworkElement
{
    public static readonly DependencyProperty KindProperty = DependencyProperty.Register(
        nameof(Kind), typeof(string), typeof(IconGlyph),
        new FrameworkPropertyMetadata(null, FrameworkPropertyMetadataOptions.AffectsRender));

    public static readonly DependencyProperty SizeProperty = DependencyProperty.Register(
        nameof(Size), typeof(double), typeof(IconGlyph),
        new FrameworkPropertyMetadata(16d, FrameworkPropertyMetadataOptions.AffectsMeasure
            | FrameworkPropertyMetadataOptions.AffectsRender));

    public static readonly DependencyProperty StrokeWidthProperty = DependencyProperty.Register(
        nameof(StrokeWidth), typeof(double), typeof(IconGlyph),
        new FrameworkPropertyMetadata(TablerIcons.StrokeWidth, FrameworkPropertyMetadataOptions.AffectsRender));

    /// <summary>填充式图标（播放键、日、月）：这些路径本身就是实心轮廓，描边会糊成一团。</summary>
    public static readonly DependencyProperty FilledProperty = DependencyProperty.Register(
        nameof(Filled), typeof(bool), typeof(IconGlyph),
        new FrameworkPropertyMetadata(false, FrameworkPropertyMetadataOptions.AffectsRender));

    /// <summary>图标颜色。带 Inherits，模板里不必逐个赋值就能继承所在行的前景色。</summary>
    public static readonly DependencyProperty ForegroundProperty = DependencyProperty.Register(
        nameof(Foreground), typeof(Brush), typeof(IconGlyph),
        new FrameworkPropertyMetadata(Brushes.Black,
            FrameworkPropertyMetadataOptions.AffectsRender | FrameworkPropertyMetadataOptions.Inherits));

    public string? Kind
    {
        get => (string?)GetValue(KindProperty);
        set => SetValue(KindProperty, value);
    }

    public double Size
    {
        get => (double)GetValue(SizeProperty);
        set => SetValue(SizeProperty, value);
    }

    public double StrokeWidth
    {
        get => (double)GetValue(StrokeWidthProperty);
        set => SetValue(StrokeWidthProperty, value);
    }

    public bool Filled
    {
        get => (bool)GetValue(FilledProperty);
        set => SetValue(FilledProperty, value);
    }

    public Brush? Foreground
    {
        get => (Brush?)GetValue(ForegroundProperty);
        set => SetValue(ForegroundProperty, value);
    }

    protected override Size MeasureOverride(Size availableSize) => new(Size, Size);

    protected override void OnRender(DrawingContext drawingContext)
    {
        var geometries = TablerIcons.Get(Kind);
        if (geometries.Count == 0) return;

        var brush = Foreground ?? Brushes.Black;
        var scale = Size / TablerIcons.ViewBox;

        // 描边宽度按「屏幕上 StrokeWidth 像素」反推：几何会被缩放到 Size，
        // 不先除回去，16px 图标上的线会细到不足 1px。
        var thickness = Filled ? 0d : Math.Max(StrokeWidth, 0.6) / Math.Max(scale, 0.01);
        var pen = Filled
            ? null
            : new Pen(brush, thickness)
            {
                StartLineCap = PenLineCap.Round,
                EndLineCap = PenLineCap.Round,
                LineJoin = PenLineJoin.Round,
            };

        drawingContext.PushTransform(new ScaleTransform(scale, scale));
        foreach (var geometry in geometries)
        {
            drawingContext.DrawGeometry(Filled ? brush : null, pen, geometry);
        }

        drawingContext.Pop();
    }
}
