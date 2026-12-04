using System.Windows.Controls;
using MeetStar_Launcher.Backend.ViewModels;

namespace MeetStar_Launcher.Backend.Views;

/// <summary>提示条宿主。列表与条目模板都在 XAML 里，这里只把数据源接上。</summary>
public partial class ToastHost : UserControl
{
    public ToastHost()
    {
        InitializeComponent();
        DataContextChanged += (_, _) => Bind();
    }

    private void Bind()
    {
        List.ItemsSource = (DataContext as MainViewModel)?.Toasts;
    }
}
