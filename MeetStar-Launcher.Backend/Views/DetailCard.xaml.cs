using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using MeetStar_Launcher.Backend.Services;
using MeetStar_Launcher.Backend.ViewModels;

namespace MeetStar_Launcher.Backend.Views;

/// <summary>
/// 详情卡（旧前端 GameDetail.vue 的 WPF 实现）：选中游戏后替代居中字标。
/// 右键菜单与旧前端一致：启动 / 编辑 / 从列表移除；「最近玩过」点一下切换选中。
/// </summary>
public partial class DetailCard : UserControl
{
    private MainViewModel? _observed;

    private ContextMenu? _cardMenu;

    public DetailCard()
    {
        InitializeComponent();

        DataContextChanged += OnDataContextChanged;
        Unloaded += OnUnloaded;
        MouseRightButtonUp += OnCardContextMenu;
    }

    /// <summary>菜单在 Resources 里：DataContext 变化后重新取一次，让 MenuItem 的绑定跟上。</summary>
    private ContextMenu? CardMenu =>
        _cardMenu ??= TryFindResource("CardMenu") as ContextMenu;

    /// <summary>窗口尺寸变化后由宿主调用：重采面板模糊参数。</summary>
    public void RefreshBlur() => Surface.Refresh();

    private MainViewModel? Vm => DataContext as MainViewModel;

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
        // 底图随选中游戏换：面板模糊要跟着重采一次
        if (e.PropertyName is nameof(MainViewModel.BackdropImage)
            or nameof(MainViewModel.IsBackdropActive))
        {
            Surface.Refresh();
        }
    }

    /// <summary>hero 的「更多」按钮与整卡右键共用同一套菜单。</summary>
    private void OnMoreClick(object sender, RoutedEventArgs e)
    {
        if (Vm?.Selected is null) return;

        if (CardMenu is { } menu)
        {
            menu.PlacementTarget = sender as Button;
            menu.Placement = System.Windows.Controls.Primitives.PlacementMode.Bottom;
            menu.IsOpen = true;
        }
    }

    private void OnRecentClick(object sender, RoutedEventArgs e)
    {
        if ((sender as FrameworkElement)?.Tag is not GameItem game) return;

        Vm?.Select(game);
    }

    /// <summary>卡片右键。空手右键不给菜单：没选中时卡片不可见。</summary>
    private void OnCardContextMenu(object sender, MouseButtonEventArgs e)
    {
        if (Vm?.Selected is null) return;

        if (CardMenu is { } menu)
        {
            menu.PlacementTarget = this;
            menu.Placement = System.Windows.Controls.Primitives.PlacementMode.MousePoint;
            menu.IsOpen = true;
            e.Handled = true;
        }
    }
}
