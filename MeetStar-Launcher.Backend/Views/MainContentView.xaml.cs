using System.Windows;
using System.Windows.Controls;

namespace MeetStar_Launcher.Backend.Views;

/// <summary>
/// 主区容器。三块内容（首页 / 游戏库 / 设置）都在 XAML 里，这里只把面板模糊的刷新
/// 转发给需要采样下层内容的子视图。
/// </summary>
public partial class MainContentView : UserControl
{
    public MainContentView()
    {
        InitializeComponent();
    }

    /// <summary>窗口在尺寸或背景变化后调用：重采各面板的模糊参数。</summary>
    public void RefreshBlur()
    {
        Settings?.RefreshBlur();
    }
}
