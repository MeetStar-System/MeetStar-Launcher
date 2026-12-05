using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;
using System.Windows.Shell;
using MeetStar_Launcher.Backend.Interop;
using MeetStar_Launcher.Backend.Resources;
using MeetStar_Launcher.Backend.Services;
using MeetStar_Launcher.Backend.Theming;
using MeetStar_Launcher.Backend.ViewModels;
using MeetStar_Launcher.Backend.Views;

namespace MeetStar_Launcher.Backend;

/// <summary>
/// 主窗口。只承担三件必须贴着窗口做的事：
/// <list type="number">
///   <item>把「透明档 / 实体档」真的落到窗口上（Win32 与 WPF 两侧都要改）；</item>
///   <item>底图层（网格、图片、遮罩）的渲染，因为面板模糊要采样它；</item>
///   <item>全局键盘（↑↓ 换游戏、Enter 启动、F2 编辑、Esc 回首页）。</item>
/// </list>
/// 其余界面逻辑都在视图模型里。
/// </summary>
public partial class MainWindow : Window
{
    private const int WM_DWMCOMPOSITIONCHANGED = 0x031E;

    private readonly MainViewModel _vm;
    private readonly AppearanceService _appearance;

    /// <summary>本轮生效的窗口形态。透明档要特殊处理 CompositionTarget 与窗口材质。</summary>
    private WindowSurface _appliedSurface = WindowSurface.Opaque;

    /// <summary>本轮材质着色用的明暗。切换主题时材质浓度参数不变，但取色要换一套。</summary>
    private AppTheme _appliedTheme = AppTheme.Light;

    private bool _maximized;

    /// <summary>EULA 查看对话框。账户抽屉需要往里塞内容，所以暴露成属性而不是只留在窗口内。</summary>
    public EulaDialog EulaDialog => Eula;

    public MainWindow(MainViewModel viewModel, AppearanceService appearance)
    {
        _vm = viewModel;
        _appearance = appearance;

        InitializeComponent();

        DataContext = viewModel;

        Icon = App.LoadWindowIcon();
        ApplyChromeForSurface(_appearance.Surface);

        SourceInitialized += OnSourceInitialized;
        Loaded += OnLoaded;
        Closing += OnClosing;
        StateChanged += OnStateChanged;
        Activated += (_, _) => viewModel.WindowActive = true;
        Deactivated += (_, _) => viewModel.WindowActive = false;

        viewModel.PropertyChanged += OnViewModelPropertyChanged;
        viewModel.EditRequested += OnEditRequested;
        viewModel.DeleteRequested += OnDeleteRequested;
        _appearance.Changed += OnAppearanceChanged;

        // 侧栏展开 / 收起要同步主区的左内边距（收缩态轨道固定 64px）
        Sidebar.ExpandedChanged += (_, expanded) => ApplySidebarLayout(expanded);

        PreviewKeyDown += OnPreviewKeyDown;
    }

    // ───────────────────────── 窗口与背板 ─────────────────────────

    private void OnSourceInitialized(object? sender, EventArgs e)
    {
        var handle = new WindowInteropHelper(this).Handle;
        WindowBackdrop.ApplyShape(handle);
        WindowBackdrop.ApplyDarkMode(handle, _appearance.Theme == AppTheme.Dark);

        ApplySurface(_appearance.Surface, force: true);

        if (HwndSource.FromHwnd(handle) is { } source)
        {
            source.AddHook(WndProc);
        }
    }

    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        // 桌面合成重建（改缩放、切用户、插拔显示器）后材质会丢，重挂一次
        if (msg == WM_DWMCOMPOSITIONCHANGED)
        {
            ApplySurface(_appearance.Surface, force: true);
        }

        return IntPtr.Zero;
    }

    /// <summary>
    /// 切换窗口形态。
    ///
    /// WPF 不允许运行时改 <see cref="Window.AllowsTransparency"/>，所以两档各用一条路：
    /// <list type="bullet">
    ///   <item>透明档：AllowsTransparency=true 建成分层窗口，再用 SetWindowCompositionAttribute
    ///         挂亚克力。这是本机唯一实测能真的透出桌面并被模糊的路径。</item>
    ///   <item>实体档：AllowsTransparency=false，窗口自绘底图，文字保持 ClearType 锐利。</item>
    /// </list>
    /// 两档之间无法原地切换，所以这条路只在启动时生效一次：设置页切档后提示重启，
    /// 由下次启动按新值建窗。这是 WPF 的硬限制，绕过去只能自绘整个窗口。
    /// </summary>
    private void ApplyChromeForSurface(WindowSurface surface)
    {
        // AllowsTransparency 只能在建窗（Show 之前）设置，这里只做一次
        AllowsTransparency = surface == WindowSurface.Transparent;
        Background = Brushes.Transparent;
    }

    private void ApplySurface(WindowSurface surface, bool force)
    {
        var dark = _appearance.Theme == AppTheme.Dark;
        var theme = _appearance.Theme;

        // 两个入参都要判：只比 surface 会在明暗切换时提前返回，
        // 结果是分层窗口仍按旧色调着色，深色模式下画布亮得像没换过主题
        if (!force && _appliedSurface == surface && _appliedTheme == theme) return;

        _appliedSurface = surface;
        _appliedTheme = theme;

        var handle = new WindowInteropHelper(this).Handle;
        if (handle == IntPtr.Zero) return;

        var palette = dark ? PaletteColors.Dark : PaletteColors.Light;

        if (surface == WindowSurface.Transparent)
        {
            // 分层窗口：客户区逐像素透明，材质来自系统合成层
            WindowBackdrop.SetTransparentComposition(handle, transparent: true);

            var alpha = (byte)Math.Round(0xFF * Math.Clamp(_appearance.Settings.BackgroundOpacity, 0, 100) / 100d);
            var tint = (byte)Math.Min(0xFF, alpha + BackdropTintFloor(ThemeEnumNames.ParseMaterial(_appearance.Settings.Material)));
            WindowComposition.EnableAcrylic(handle, tint, palette.Canvas.R, palette.Canvas.G, palette.Canvas.B);
        }
        else
        {
            // 实体档：撤掉材质，让系统按不透明合成，文字保住 ClearType
            WindowComposition.Disable(handle);
            WindowBackdrop.SetTransparentComposition(handle, transparent: false);
        }

        WindowBackdrop.ApplyDarkMode(handle, dark);
    }

    /// <summary>
    /// 亚克力底色在「窗口底色透明度」之上再加的一层保底不透明度。
    /// 设置里的背景不透明度 0 表示「完全透出桌面」，此时若合成层的染色也是 0，
    /// 窗口就只剩桌面原样，既没有模糊也没有底色，透明档等于什么都没做。
    /// 按材质给不同的保底值，让三档在同一个背景不透明度下有可见差异。
    /// </summary>
    private static byte BackdropTintFloor(MaterialKind material) => material switch
    {
        MaterialKind.Acrylic => 0x8C,
        MaterialKind.Frosted => 0xA0,
        _ => 0,
    };

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        RenderBackdrop();
        ApplySidebarLayout(Sidebar.IsExpanded);
        QueueBlurRefresh();
    }

    private void OnStateChanged(object? sender, EventArgs e)
    {
        _maximized = WindowState == WindowState.Maximized;

        // 最大化时贴边，四角不留缝；否则系统的贴靠预览会在缝里露出桌面
        SurfaceFrame.CornerRadius = _maximized ? new CornerRadius(0) : new CornerRadius(12);
        SurfaceFrame.BorderThickness = _maximized ? new Thickness(0) : new Thickness(1);
        InputFloor.CornerRadius = _maximized ? new CornerRadius(0) : new CornerRadius(12);

        // 最大化后窗口比工作区大 8px（阴影边框），把主体收回来
        BodyGrid.Margin = _maximized
            ? new Thickness(8, 40 + 8, 8, 8)
            : new Thickness(0, 40, 0, 0);

        QueueBlurRefresh();
    }

    private void OnAppearanceChanged(object? sender, EventArgs e)
    {
        RenderBackdrop();
        ApplySurface(_appearance.Surface, force: false);

        var handle = new WindowInteropHelper(this).Handle;
        if (handle != IntPtr.Zero)
        {
            WindowBackdrop.ApplyDarkMode(handle, _appearance.Theme == AppTheme.Dark);
        }

        QueueBlurRefresh();
    }

    // ───────────────────────── 底图 ─────────────────────────

    /// <summary>
    /// 画底图：网格浓度、图片与遮罩都由设置决定。
    ///
    /// 透明背景档（<see cref="BackgroundKind.None"/>）会撤掉网格与遮罩，让桌面直接透出；
    /// 网格档与图片档则铺满。底图上的文字改成白色并加暗边，由视图绑定 IsBackdropActive 处理。
    /// </summary>
    private void RenderBackdrop()
    {
        var settings = _appearance.Settings;
        var kind = _appearance.Background;
        var surface = _appearance.Surface;

        // 透明档 + 透明背景：整层留空，桌面由系统材质透上来
        var showLayers = !(surface == WindowSurface.Transparent && kind == BackgroundKind.None);

        GridMajorLayer.Opacity = showLayers && kind == BackgroundKind.Grid
            ? (double)Application.Current.Resources["Value.GridMajorOpacity"]
            : 0;
        GridMinorLayer.Opacity = showLayers && kind == BackgroundKind.Grid
            ? (double)Application.Current.Resources["Value.GridMinorOpacity"]
            : 0;

        var image = kind == BackgroundKind.Image
            ? ResolveWallpaper(settings) ?? _vm.BackdropImage
            : _vm.BackdropImage;
        BackdropImage.Source = image;

        if (image is not null)
        {
            var blur = settings.BackgroundBlur;
            // 底图自带模糊时把绘制区域外扩，避免图片边缘被虚化后透出底色
            BackdropImage.Effect = blur > 0
                ? new BlurEffect
                {
                    Radius = blur * 2,
                    KernelType = KernelType.Gaussian,
                    RenderingBias = RenderingBias.Performance,
                }
                : null;
            BackdropImage.Margin = blur > 0 ? new Thickness(-blur * 2) : new Thickness(0);

            BackdropShade.Opacity = Math.Clamp(settings.BackgroundDim, 0, 80) / 100d;
            BackdropShade.Visibility = Visibility.Visible;
        }
        else
        {
            BackdropImage.Effect = null;
            BackdropImage.Margin = new Thickness(0);
            BackdropShade.Visibility = Visibility.Collapsed;
        }

        // 底部暗角只属于首页且要有底图
        var scrimVisible = _vm.IsBackdropActive && image is not null;
        HomeScrim.Visibility = scrimVisible ? Visibility.Visible : Visibility.Collapsed;
        HomeScrim.Height = ActualHeight * 0.36;
        RefreshScrims();
    }

    /// <summary>
    /// 两层遮罩的画刷。侧栏抽屉的压暗层与底部暗角都用调色板的 Scrim，
    /// 主题切换后必须重算：XAML 里写死的颜色会在切主题后留旧色。
    /// </summary>
    private void RefreshScrims()
    {
        var scrim = Application.Current.TryFindResource("Brush.Scrim") as SolidColorBrush
                    ?? new SolidColorBrush(Colors.Black);

        SidebarScrim.Background = scrim;

        // 底部暗角是界面上唯一使用渐变的地方：遮罩要溶进底图，硬边会把人像与按钮割开。
        // 用代码建而不是写在 XAML 里，是因为 GradientStop.Color 不是依赖属性，吃不到
        // DynamicResource，主题切换时只能自己按当前调色板重建。
        var transparent = Color.FromArgb(0, scrim.Color.R, scrim.Color.G, scrim.Color.B);
        var fade = new LinearGradientBrush(
            new GradientStopCollection
            {
                new GradientStop(transparent, 0),
                new GradientStop(scrim.Color, 1),
            },
            new Point(0, 1),
            new Point(0, 0));
        fade.Freeze();
        HomeScrim.Background = fade;
    }

    private BitmapImage? ResolveWallpaper(Models.AppearanceSettings settings)
    {
        var path = settings.WallpaperPath;
        return string.IsNullOrWhiteSpace(path) ? null : AvatarService.TryLoadImage(path);
    }

    private void QueueBlurRefresh()
    {
        // 布局与尺寸变化后统一刷新一次面板模糊的采样参数
        Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Loaded, () =>
        {
            MainContent.RefreshBlur();
            Sidebar.RefreshBlur();
            TitleBar.RefreshBlur();
            Editor.RefreshBlur();
            Eula.RefreshBlur();
        });
    }

    // ───────────────────────── 侧栏 ─────────────────────────

    private void ApplySidebarLayout(bool expanded)
    {
        var rail = (double)Application.Current.Resources["Size.SidebarRail"];

        // 侧栏浮在内容之上：主区永远只让出轨道宽度，展开不挤内容
        RailColumn.Width = new GridLength(rail);
        SidebarScrim.Opacity = expanded ? 1 : 0;
        SidebarScrim.IsHitTestVisible = expanded;
    }

    private void OnSidebarScrimDown(object sender, MouseButtonEventArgs e)
    {
        Sidebar.Collapse();
        e.Handled = true;
    }

    // ───────────────────────── 编辑与删除 ─────────────────────────

    private void OnEditRequested(object? sender, EditRequestEventArgs e) => Editor.Open(e.Item);

    private void OnDeleteRequested(object? sender, EditRequestEventArgs e)
    {
        if (e.Item is null) return;

        Editor.ConfirmDelete(
            Strings.Dialog_Remove_Title,
            Strings.Dialog_Remove_Body(e.Item.Name),
            e.Item);
    }

    // ───────────────────────── 键盘 ─────────────────────────

    /// <summary>
    /// 全局键。只在「没有浮层、焦点不在输入框」时生效，
    /// 避免和对话框的 Esc、列表的上下键抢同一批按键。
    /// </summary>
    private void OnPreviewKeyDown(object sender, KeyEventArgs e)
    {
        // 浮层优先：对话框自己处理 Esc 与 Enter（EULA 叠在账户抽屉上，也要先让给它）
        if (Editor.IsOpen || Eula.IsOpen || AccountDrawer.IsOpen) return;

        if (e.Key == Key.Escape)
        {
            if (_vm.View != MainView.Home) _vm.GoHomeCommand.Execute(null);
            else if (_vm.Selected is not null) _vm.GoHomeCommand.Execute(null);
            e.Handled = true;
            return;
        }

        // 焦点在输入控件里时不抢按键
        if (Keyboard.FocusedElement is TextBox or PasswordBox) return;

        if (_vm.View == MainView.Library) return;

        switch (e.Key)
        {
            case Key.Down or Key.Up when _vm.Games.Count > 0:
                StepSelection(e.Key == Key.Down ? 1 : -1);
                e.Handled = true;
                break;

            case Key.Enter when _vm.Selected is not null:
                _vm.LaunchSelectedCommand.Execute(null);
                e.Handled = true;
                break;

            case Key.F2 when _vm.Selected is not null:
                _vm.EditSelectedCommand.Execute(null);
                e.Handled = true;
                break;
        }
    }

    /// <summary>焦点在页面空白处时，上下键直接换游戏。</summary>
    private void StepSelection(int step)
    {
        var items = _vm.Games;
        if (items.Count == 0) return;

        var index = _vm.Selected is null ? -1 : items.IndexOf(_vm.Selected);
        var next = Math.Clamp(index + step, 0, items.Count - 1);
        _vm.Select(items[next]);
    }

    // ───────────────────────── 生命周期 ─────────────────────────

    private void OnClose(object? sender, RoutedEventArgs e) => Close();

    private void OnClose(object? sender, ExecutedRoutedEventArgs e) => Close();

    private void OnClosing(object? sender, CancelEventArgs e) => _vm.Dispose();

    /// <summary>标题栏的拖动与双击最大化由 WindowChrome 的命中区负责，这里只兜最大化后的拖动。</summary>
    protected override void OnMouseLeftButtonDown(MouseButtonEventArgs e)
    {
        base.OnMouseLeftButtonDown(e);

        if (_maximized && e.GetPosition(this).Y < 40)
        {
            // 最大化状态下拖动标题栏：先还原再跟着鼠标走，与系统窗口行为一致
            var cursor = PointToScreen(e.GetPosition(this));
            WindowState = WindowState.Normal;
            Left = cursor.X - Width / 2;
            Top = cursor.Y - 20;
            DragMove();
        }
    }

    private static string StringsFor(System.Globalization.CultureInfo culture, string name, string fallback) =>
        fallback;


    private void OnViewModelPropertyChanged(object? sender, PropertyChangedEventArgs e)
    {
        switch (e.PropertyName)
        {
            case nameof(MainViewModel.BackdropImage):
            case nameof(MainViewModel.IsBackdropActive):
            case nameof(MainViewModel.BackdropDim):
                RenderBackdrop();
                break;

            case nameof(MainViewModel.Selected):
            case nameof(MainViewModel.IsHome):
                QueueBlurRefresh();
                break;
        }
    }
}
