using System.Windows;
using System.Windows.Controls;
using MeetStar_Launcher.Backend.Services;
using MeetStar_Launcher.Backend.ViewModels;

namespace MeetStar_Launcher.Backend.Views;

/// <summary>游戏库：封面网格。点一张就回首页并选中它。</summary>
public partial class LibraryView : UserControl
{
    public LibraryView()
    {
        InitializeComponent();
    }

    private void OnCardClick(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { CommandParameter: GameItem game }) return;

        (DataContext as MainViewModel)?.Select(game);
    }
}
