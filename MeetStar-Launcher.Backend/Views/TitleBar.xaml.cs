using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using MeetStar_Launcher.Backend.Resources;
using MeetStar_Launcher.Backend.ViewModels;

namespace MeetStar_Launcher.Backend.Views;

/// <summary>
/// 标题栏。除了显示字标与右侧按钮，它还是拖动区的宿主：
/// 空白处的鼠标左键按下 → 拖动窗口，双击 → 最大化 / 还原。
/// </summary>
public partial class TitleBar : UserControl
{
    public TitleBar()
    {
        InitializeComponent();
        MouseLeftButtonDown += OnBarMouseDown;
    }

    private MainViewModel? Vm => DataContext as MainViewModel;

    /// <summary>面板模糊的采样参数由窗口统一刷新，这里只是被调用的入口。</summary>
    public void RefreshBlur()
    {
        // 标题栏当前不含 BackdropBlur 面板，保留方法是为了窗口那边调用时结构统一
    }

    private void OnBarMouseDown(object sender, MouseButtonEventArgs e)
    {
        if (Window.GetWindow(this) is not { } window) return;

        // 点在按钮上不拖动：按钮自己处理点击
        if (e.OriginalSource is DependencyObject source && FindAncestor<Button>(source) is not null) return;

        if (e.ClickCount == 2)
        {
            ToggleMaximize(window);
            return;
        }

        try
        {
            window.DragMove();
        }
        catch (InvalidOperationException)
        {
            // 鼠标在拖动前已抬起：没有需要处理的
        }
    }

    private void OnMinimize(object sender, RoutedEventArgs e)
    {
        if (Window.GetWindow(this) is { } window) window.WindowState = WindowState.Minimized;
    }

    private void OnToggleMaximize(object sender, RoutedEventArgs e)
    {
        if (Window.GetWindow(this) is { } window) ToggleMaximize(window);
    }

    private void OnClose(object sender, RoutedEventArgs e) => Window.GetWindow(this)?.Close();

    private void ToggleMaximize(Window window)
    {
        window.WindowState = window.WindowState == WindowState.Maximized
            ? WindowState.Normal
            : WindowState.Maximized;

        UpdateMaximizeGlyph(window.WindowState == WindowState.Maximized);
    }

    /// <summary>最大化后按钮换成「还原」图形，并更新悬停提示。</summary>
    private void UpdateMaximizeGlyph(bool maximized)
    {
        if (MaxGlyph is null || RestoreGlyph is null) return;

        MaxGlyph.Visibility = maximized ? Visibility.Collapsed : Visibility.Visible;
        RestoreGlyph.Visibility = maximized ? Visibility.Visible : Visibility.Collapsed;
        MaximizeButton.ToolTip = maximized ? Strings.Titlebar_Restore : Strings.Titlebar_Maximize;
    }

    private static T? FindAncestor<T>(DependencyObject? start)
        where T : DependencyObject
    {
        while (start is not null)
        {
            if (start is T hit) return hit;
            start = System.Windows.Media.VisualTreeHelper.GetParent(start);
        }

        return null;
    }
}
