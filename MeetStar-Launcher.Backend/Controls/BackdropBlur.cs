using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Effects;
using System.Windows.Threading;

namespace MeetStar_Launcher.Backend.Controls;

/// <summary>
/// 面板内模糊：把下层内容采样成一张 VisualBrush，模糊后填进自身背景，
/// 复刻 CSS 的 <c>backdrop-filter: blur() saturate()</c>。
///
/// 关键约束（都是实测踩出来的，改之前先看 .workbuddy/design/wpf-migration/README.md）：
/// <list type="bullet">
///   <item>模糊一定采样到自身边界之外，直接套 BlurEffect 会让面板四周出现一圈发暗的边。</item>
///   <item>所以要「负向外扩 + 裁回」：模糊层比面板大 overscan，外层 Canvas 裁到面板尺寸。</item>
///   <item>外扩不能用 Margin：Canvas 不参与 Margin 布局，会错位。必须用 Canvas.Left/Top。</item>
///   <item>Viewbox 要按面板在采样源里的实际位置反算，否则缩放窗口后面板内容会滑。</item>
///   <item><see cref="Source"/> 必须是面板的兄弟层（窗口底图层），不能是面板的祖先：
///         VisualBrush 采样祖先会连自己一起画，形成递归。</item>
/// </list>
/// </summary>
[TemplatePart(Name = ClipHostPart, Type = typeof(Canvas))]
[TemplatePart(Name = BlurLayerPart, Type = typeof(Border))]
public sealed class BackdropBlur : ContentControl
{
    private const string ClipHostPart = "PART_ClipHost";
    private const string BlurLayerPart = "PART_BlurLayer";

    /// <summary>外扩倍数：1.5 是实测能让 Gaussian 核完全落在面板内的最小值附近。</summary>
    private const double OverscanFactor = 1.5;

    public static readonly DependencyProperty BlurRadiusProperty = DependencyProperty.Register(
        nameof(BlurRadius), typeof(double), typeof(BackdropBlur),
        new FrameworkPropertyMetadata(20d, OnBlurRadiusChanged));

    /// <summary>
    /// 采样源：窗口的底图层（网格 / 壁纸）。为 null 时不模糊，
    /// 只按 <see cref="PanelBrush"/> 铺一层半透明色——与实体材质的观感一致。
    /// </summary>
    public static readonly DependencyProperty SourceProperty = DependencyProperty.Register(
        nameof(Source), typeof(Visual), typeof(BackdropBlur),
        new FrameworkPropertyMetadata(null, OnSourceChanged));

    /// <summary>面板自身的半透明底色。模糊层画完之后再盖这层。</summary>
    public static readonly DependencyProperty PanelBrushProperty = DependencyProperty.Register(
        nameof(PanelBrush), typeof(Brush), typeof(BackdropBlur),
        new FrameworkPropertyMetadata(null));

    public static readonly DependencyProperty CornerRadiusProperty = DependencyProperty.Register(
        nameof(CornerRadius), typeof(CornerRadius), typeof(BackdropBlur),
        new FrameworkPropertyMetadata(default(CornerRadius)));

    private readonly VisualBrush _brush;
    private Canvas? _clipHost;
    private Border? _blurLayer;

    public BackdropBlur()
    {
        _brush = new VisualBrush
        {
            Stretch = Stretch.Fill,
            AlignmentX = AlignmentX.Left,
            AlignmentY = AlignmentY.Top,
            ViewboxUnits = BrushMappingMode.Absolute,
            ViewportUnits = BrushMappingMode.Absolute,
            TileMode = TileMode.None,
        };

        // 缓存提示挂在元素上（RenderOptions.SetCachingHint），VisualBrush 本身没有这个属性
        SizeChanged += (_, _) => ScheduleRefresh();
        Loaded += (_, _) => ScheduleRefresh();
    }

    public double BlurRadius
    {
        get => (double)GetValue(BlurRadiusProperty);
        set => SetValue(BlurRadiusProperty, value);
    }

    public Visual? Source
    {
        get => (Visual?)GetValue(SourceProperty);
        set => SetValue(SourceProperty, value);
    }

    public Brush? PanelBrush
    {
        get => (Brush?)GetValue(PanelBrushProperty);
        set => SetValue(PanelBrushProperty, value);
    }

    public CornerRadius CornerRadius
    {
        get => (CornerRadius)GetValue(CornerRadiusProperty);
        set => SetValue(CornerRadiusProperty, value);
    }

    /// <summary>外部在底图或布局变化后调用：重新采样一次。</summary>
    public void Refresh() => ScheduleRefresh();

    public override void OnApplyTemplate()
    {
        base.OnApplyTemplate();

        _clipHost = GetTemplateChild(ClipHostPart) as Canvas;
        _blurLayer = GetTemplateChild(BlurLayerPart) as Border;

        if (_blurLayer is not null)
        {
            _blurLayer.Background = _brush;
            _blurLayer.IsHitTestVisible = false;
            RenderOptions.SetCachingHint(_blurLayer, CachingHint.Cache);
            RenderOptions.SetBitmapScalingMode(_blurLayer, BitmapScalingMode.LowQuality);
        }

        ApplyEffect();
        ScheduleRefresh();
    }

    private static void OnBlurRadiusChanged(DependencyObject d, DependencyPropertyChangedEventArgs e)
    {
        var control = (BackdropBlur)d;
        control.ApplyEffect();
        control.ScheduleRefresh();
    }

    private static void OnSourceChanged(DependencyObject d, DependencyPropertyChangedEventArgs e) =>
        ((BackdropBlur)d).ScheduleRefresh();

    private void ApplyEffect() =>
        _blurLayer?.Effect = BlurRadius <= 0.5
            ? null
            : new BlurEffect
            {
                Radius = BlurRadius,
                KernelType = KernelType.Gaussian,
                // Performance 档用近似核：面板上是底图，肉眼看不出差别但快很多
                RenderingBias = RenderingBias.Performance,
            };

    private void ScheduleRefresh()
    {
        // 布局在这一帧还没算完，立刻取 ActualWidth 会拿到上一轮的值
        Dispatcher.BeginInvoke(DispatcherPriority.Loaded, RefreshCore);
    }

    private void RefreshCore()
    {
        if (_clipHost is null || _blurLayer is null) return;

        var width = ActualWidth;
        var height = ActualHeight;
        if (width <= 0 || height <= 0) return;

        _clipHost.Width = width;
        _clipHost.Height = height;

        var radius = BlurRadius;
        if (radius <= 0.5 || Source is null)
        {
            // 无模糊：把采样层收回到面板大小并断开采样源，只留面板底色
            _blurLayer.Width = width;
            _blurLayer.Height = height;
            Canvas.SetLeft(_blurLayer, 0);
            Canvas.SetTop(_blurLayer, 0);
            _brush.Visual = null;
            return;
        }

        var overscan = Math.Ceiling(radius * OverscanFactor);
        var layerWidth = width + overscan * 2;
        var layerHeight = height + overscan * 2;

        _blurLayer.Width = layerWidth;
        _blurLayer.Height = layerHeight;
        Canvas.SetLeft(_blurLayer, -overscan);
        Canvas.SetTop(_blurLayer, -overscan);

        if (!TryResolveOrigin(out var origin)) return;

        _brush.Visual = Source;
        _brush.Viewbox = new Rect(origin.X - overscan, origin.Y - overscan, layerWidth, layerHeight);
        _brush.Viewport = new Rect(0, 0, layerWidth, layerHeight);
    }

    /// <summary>
    /// 面板左上角在采样源坐标系里的位置。取不到（未挂进视觉树、源已释放）时返回 false，
    /// 保留上一轮的采样参数比换成 (0,0) 更稳——后者会让面板内容突然跳到左上角。
    /// </summary>
    private bool TryResolveOrigin(out Point origin)
    {
        origin = default;
        if (Source is not UIElement source || ReferenceEquals(source, this)) return false;

        try
        {
            origin = TranslatePoint(new Point(0, 0), source);
            return true;
        }
        catch (InvalidOperationException)
        {
            return false;
        }
    }
}
