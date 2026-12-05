using System.Windows;
using MeetStar_Launcher.Backend.Resources;
using Microsoft.Win32;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>
/// 文件与目录选择。界面只把结果当字符串用，对话框的坐标与样式由系统提供。
/// 从 WinForms 切到 WPF 后这三个方法的语义完全等价，只是换成了 Microsoft.Win32 的实现。
/// </summary>
public class DialogService
{
    /// <summary>选可执行文件；用户取消时返回 null。</summary>
    public string? PickExecutable(Window? owner = null)
    {
        var dialog = new OpenFileDialog
        {
            Title = Strings.Editor_Executable,
            Filter = $"{Strings.Editor_Executable} (*.exe;*.lnk)|*.exe;*.lnk|*|*.*",
            CheckFileExists = true,
        };

        return Show(dialog, owner) ? dialog.FileName : null;
    }

    /// <summary>选工作目录；用户取消时返回 null。</summary>
    public string? PickFolder(Window? owner = null)
    {
        var dialog = new OpenFolderDialog
        {
            Title = Strings.Editor_WorkingDirectory,
            Multiselect = false,
        };

        return Show(dialog, owner) ? dialog.FolderName : null;
    }

    /// <summary>选一张图标图片；用户取消时返回 null。</summary>
    public string? PickImage(Window? owner = null)
    {
        var dialog = new OpenFileDialog
        {
            Title = Strings.Editor_Icon,
            Filter = $"{Strings.Editor_Icon} (*.png;*.ico;*.jpg;*.jpeg;*.webp)|*.png;*.ico;*.jpg;*.jpeg;*.webp|*|*.*",
            CheckFileExists = true,
        };

        return Show(dialog, owner) ? dialog.FileName : null;
    }

    /// <summary>壁纸图片单独一档：只收常见位图格式，不让用户选中 ico 之类会被缩放的源。</summary>
    public string? PickWallpaper(Window? owner = null)
    {
        var dialog = new OpenFileDialog
        {
            Title = Strings.Settings_Background_Pick,
            Filter = $"{Strings.Editor_Icon} (*.png;*.jpg;*.jpeg;*.webp;*.bmp)|*.png;*.jpg;*.jpeg;*.webp;*.bmp",
            CheckFileExists = true,
        };

        return Show(dialog, owner) ? dialog.FileName : null;
    }

    /// <summary>
    /// 有宿主窗口时用模态归属，否则无主弹窗。无主弹窗在窗口被置顶时会跑到后面去。
    /// </summary>
    private static bool Show(CommonDialog dialog, Window? owner) =>
        owner is null ? dialog.ShowDialog() == true : dialog.ShowDialog(owner) == true;
}
