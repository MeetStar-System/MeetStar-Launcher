using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media.Animation;
using System.Windows.Threading;
using MeetStar_Launcher.Backend.Resources;
using MeetStar_Launcher.Backend.Services;
using MeetStar_Launcher.Backend.ViewModels;

namespace MeetStar_Launcher.Backend.Views;

/// <summary>
/// 侧栏。展开时压在主区上（主区只让出 64px 轨道），拖动右缘可调宽。
///
/// 状态全部来自设置文件：展开与否、宽度都由 <see cref="AppearanceService"/> 持久化，
/// 这样重启后回到同一种形态。
/// </summary>
public partial class SidebarView : UserControl
{
    private const double RailWidth = 64;
    private const double MinSidebarWidth = 208;
    private const double MaxSidebarWidth = 380;
    private const double DefaultWidth = 264;

    private bool _dragging;
    private double _dragStartX;
    private double _dragStartWidth;

    public SidebarView()
    {
        InitializeComponent();

        Grip.MouseLeftButtonDown += OnGripDown;
        Grip.MouseMove += OnGripMove;
        Grip.MouseLeftButtonUp += OnGripUp;
        Grip.MouseDown += OnGripDoubleClick;

        Loaded += OnLoaded;
    }

    /// <summary>展开 / 收起状态变化。窗口据此切换主区左内边距与遮蔽罩。</summary>
    public event EventHandler<bool>? ExpandedChanged;

    public bool IsExpanded { get; private set; }

    private AppearanceService? _appearance;

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        _appearance = (Application.Current as App)?.Services?.Appearance;
        IsExpanded = _appearance?.Settings.SidebarExpanded ?? false;

        ApplyExpanded(IsExpanded);
        ExpandedChanged?.Invoke(this, IsExpanded);
    }

    /// <summary>由窗口在尺寸变化后调用，用来统一刷新面板模糊的采样。</summary>
    public void RefreshBlur()
    {
        // 侧栏当前不用 BackdropBlur 面板（它的底是 PaneFill 的纯色），
        // 保留方法是为了窗口那边调用时结构统一
    }

    /// <summary>外部（点遮蔽罩 / 点主区）收起侧栏。展开态只是临时借用宽度，视线移开就收回。</summary>
    public void Collapse()
    {
        if (!IsExpanded) return;
        SetExpanded(false, persist: true);
    }

    private void OnToggleExpand(object sender, RoutedEventArgs e) =>
        SetExpanded(!IsExpanded, persist: true);

    private void SetExpanded(bool expanded, bool persist)
    {
        IsExpanded = expanded;
        ApplyExpanded(expanded, animate: true);

        if (persist && _appearance is not null)
        {
            _appearance.SetSidebar(expanded, (int)Root.Width);
        }

        ExpandedChanged?.Invoke(this, expanded);
    }

    /// <summary>
    /// 落定展开态。收缩时文字整块折叠（Visibility 而不是 Opacity）：
    /// 只改透明度会让 64px 轨道被撑出横向滚动，也仍能被 Tab 聚焦。
    /// 展开时反过来——先让文字可见再淡入，否则宽度动画期间标签是缺的。
    /// </summary>
    private void ApplyExpanded(bool expanded, bool animate = false)
    {
        var target = expanded ? ClampWidth(_appearance?.Settings.SidebarWidth ?? DefaultWidth) : RailWidth;
        var labels = FindLabels().ToList();

        ToggleLabel.Text = expanded ? Strings.Sidebar_Collapse : Strings.Sidebar_Expand;
        ToggleButton.ToolTip = ToggleLabel.Text;

        if (!animate)
        {
            Root.BeginAnimation(WidthProperty, null);
            Root.Width = target;
            foreach (var label in labels)
            {
                label.BeginAnimation(OpacityProperty, null);
                label.Visibility = expanded ? Visibility.Visible : Visibility.Collapsed;
                label.Opacity = 1;
            }

            return;
        }

        // 宽度动画的起点取当前实际宽度：快速连点两次时不会从 64 跳回 264 再走一遍
        var from = Root.ActualWidth > 0 ? Root.ActualWidth : Root.Width;
        Root.Width = target;

        foreach (var label in labels)
        {
            label.Visibility = Visibility.Visible;
        }

        var ease = FindResource("Ease.Out") as KeySpline;
        Root.BeginAnimation(WidthProperty, Tween(from, target, DurationEnter, ease));

        foreach (var label in labels)
        {
            // 收起时文字先退场，展开时等宽度走开一点再进，避免文字在 64px 里被压成一条
            label.BeginAnimation(OpacityProperty, Tween(expanded ? 0 : 1, expanded ? 1 : 0, DurationFast, ease));
        }

        if (!expanded) CollapseLabelsLater(labels);
    }

    /// <summary>
    /// 淡出走完再折叠。Visibility 和 Opacity 同时改会让文字瞬间消失，
    /// 那时宽度动画还在走，看起来像侧栏先空掉一块再缩。
    /// </summary>
    private void CollapseLabelsLater(IReadOnlyList<TextBlock> labels)
    {
        var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(DurationFast + 0.02) };
        timer.Tick += (_, _) =>
        {
            timer.Stop();
            if (IsExpanded) return;

            foreach (var label in labels)
            {
                label.Visibility = Visibility.Collapsed;
                label.Opacity = 1;
            }
        };
        timer.Start();
    }

    private const double DurationEnter = 0.21;
    private const double DurationFast = 0.11;

    private static DoubleAnimationUsingKeyFrames Tween(double from, double to, double seconds, KeySpline? spline)
    {
        var animation = new DoubleAnimationUsingKeyFrames { FillBehavior = FillBehavior.Stop };
        animation.KeyFrames.Add(new LinearDoubleKeyFrame(from, KeyTime.FromTimeSpan(TimeSpan.Zero)));
        animation.KeyFrames.Add(new SplineDoubleKeyFrame(to, KeyTime.FromTimeSpan(TimeSpan.FromSeconds(seconds)), spline));
        return animation;
    }

    private IEnumerable<TextBlock> FindLabels()
    {
        yield return ToggleLabel;
        foreach (var row in new[] { HomeRow, LibraryRow, SettingsRow })
        {
            if (row.Content is Grid grid && grid.Children.Count > 1 && grid.Children[1] is TextBlock label)
            {
                yield return label;
            }
        }
    }

    private static double ClampWidth(double value) =>
        Math.Clamp(Math.Round(value), MinSidebarWidth, MaxSidebarWidth);

    // ───────────────────────── 拖拽调宽 ─────────────────────────

    private void OnGripDown(object sender, MouseButtonEventArgs e)
    {
        if (!IsExpanded) return;

        _dragging = true;
        _dragStartX = e.GetPosition(this).X;
        _dragStartWidth = Root.Width;
        _ = Grip.CaptureMouse();
        e.Handled = true;
    }

    private void OnGripMove(object sender, MouseEventArgs e)
    {
        if (!_dragging) return;

        var delta = e.GetPosition(this).X - _dragStartX;
        Root.Width = ClampWidth(_dragStartWidth + delta);
    }

    private void OnGripUp(object sender, MouseButtonEventArgs e)
    {
        if (!_dragging) return;

        _dragging = false;
        Grip.ReleaseMouseCapture();

        _appearance?.SetSidebar(true, (int)Root.Width);
        ExpandedChanged?.Invoke(this, true);
        e.Handled = true;
    }

    /// <summary>双击恢复默认宽度。拖窄到这个程度再想调回来，逐个像素拖太慢。</summary>
    private void OnGripDoubleClick(object sender, MouseButtonEventArgs e)
    {
        if (e.ClickCount != 2) return;

        Root.Width = DefaultWidth;
        _appearance?.SetSidebar(true, (int)DefaultWidth);
        ExpandedChanged?.Invoke(this, true);
        e.Handled = true;
    }

    // ───────────────────────── 导航 ─────────────────────────

    private void OnHomeChecked(object sender, RoutedEventArgs e)
    {
        if (DataContext is MainViewModel vm) vm.GoHomeCommand.Execute(null);
    }

    private void OnLibraryChecked(object sender, RoutedEventArgs e)
    {
        if (DataContext is MainViewModel vm) vm.ShowLibraryCommand.Execute(null);
    }

    private void OnSettingsChecked(object sender, RoutedEventArgs e)
    {
        if (DataContext is MainViewModel vm) vm.ShowSettingsCommand.Execute(null);
    }

    /// <summary>
    /// 视图被程序改回首页时，侧栏的选中项要跟上。
    /// 由窗口在视图变化后调用：视图模型不知道侧栏的行控件。
    /// </summary>
    public void SyncSelection(MainView view)
    {
        var target = view switch
        {
            MainView.Library => LibraryRow,
            MainView.Settings => SettingsRow,
            _ => HomeRow,
        };

        if (!target.IsChecked.GetValueOrDefault()) target.IsChecked = true;
    }
}
