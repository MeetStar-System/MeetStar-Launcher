using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;
using MeetStar_Launcher.Backend.ViewModels;

namespace MeetStar_Launcher.Backend.Views;

/// <summary>
/// 主区容器。三块内容（首页 / 游戏库 / 设置）都在 XAML 里，这里只把面板模糊的刷新
/// 转发给需要采样下层内容的子视图。
/// </summary>
public partial class MainContentView : UserControl
{
    /// <summary>页面切换的入场时长，与 Duration.Base 同值。</summary>
    private const double PageEnterSeconds = 0.17;

    /// <summary>入场时从下往上抬的位移量（设备无关像素）。</summary>
    private const double PageEnterOffset = 10;

    private MainViewModel? _observed;

    public MainContentView()
    {
        InitializeComponent();

        DataContextChanged += OnDataContextChanged;
        Unloaded += OnUnloaded;
    }

    /// <summary>窗口在尺寸或变化后调用：重采各面板的模糊参数。</summary>
    public void RefreshBlur()
    {
        Settings?.RefreshBlur();
        Detail?.RefreshBlur();
    }

    private void OnDataContextChanged(object sender, DependencyPropertyChangedEventArgs e)
    {
        if (_observed is not null)
        {
            _observed.PropertyChanged -= OnViewModelPropertyChanged;
        }

        _observed = e.NewValue as MainViewModel;

        if (_observed is not null)
        {
            _observed.PropertyChanged += OnViewModelPropertyChanged;
        }
    }

    private void OnUnloaded(object sender, RoutedEventArgs e)
    {
        if (_observed is null) return;

        _observed.PropertyChanged -= OnViewModelPropertyChanged;
        _observed = null;
    }

    private void OnViewModelPropertyChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (e.PropertyName is not (nameof(MainViewModel.View) or nameof(MainViewModel.IsHome)
            or nameof(MainViewModel.IsLibrary) or nameof(MainViewModel.IsSettings)))
        {
            return;
        }

        // 三个面板的 Visibility 由绑定先落定，这里只负责让新露出来的那块入场。
        // 用 Loaded 优先级排队：属性变更通知发完之后，Visibility 才是最终值。
        Dispatcher.BeginInvoke(new Action(AnimateVisiblePanel), System.Windows.Threading.DispatcherPriority.Loaded);
    }

    private void AnimateVisiblePanel()
    {
        foreach (var panel in new FrameworkElement[] { HomeView, Library, Settings })
        {
            if (panel is null || panel.Visibility != Visibility.Visible) continue;

            var shift = new TranslateTransform(0, PageEnterOffset);
            panel.RenderTransform = shift;

            var ease = TryFindResource("Ease.Out") as KeySpline;

            var fade = new DoubleAnimationUsingKeyFrames { FillBehavior = FillBehavior.Stop };
            fade.KeyFrames.Add(new LinearDoubleKeyFrame(0, KeyTime.FromTimeSpan(TimeSpan.Zero)));
            fade.KeyFrames.Add(new SplineDoubleKeyFrame(1, KeyTime.FromTimeSpan(TimeSpan.FromSeconds(PageEnterSeconds)), ease));

            var rise = new DoubleAnimationUsingKeyFrames { FillBehavior = FillBehavior.Stop };
            rise.KeyFrames.Add(new LinearDoubleKeyFrame(PageEnterOffset, KeyTime.FromTimeSpan(TimeSpan.Zero)));
            rise.KeyFrames.Add(new SplineDoubleKeyFrame(0, KeyTime.FromTimeSpan(TimeSpan.FromSeconds(PageEnterSeconds)), ease));

            panel.BeginAnimation(OpacityProperty, fade);
            shift.BeginAnimation(TranslateTransform.YProperty, rise);

            return;
        }
    }
}
