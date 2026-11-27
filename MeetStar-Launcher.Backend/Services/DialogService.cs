namespace MeetStar_Launcher.Backend.Services;

/// <summary>
/// 封装 WinForms 通用文件/文件夹选择对话框。
/// WebView2 事件运行在 UI 线程，模态对话框可安全弹出。
/// </summary>
public class DialogService
{
    public string? PickExecutable()
    {
        using var dialog = new OpenFileDialog
        {
            Title = "选择可执行文件",
            Filter = "可执行文件 (*.exe;*.lnk)|*.exe;*.lnk|所有文件 (*.*)|*.*",
            CheckFileExists = true,
        };
        return dialog.ShowDialog() == DialogResult.OK ? dialog.FileName : null;
    }

    public string? PickFolder()
    {
        using var dialog = new FolderBrowserDialog
        {
            Description = "选择工作目录",
            ShowNewFolderButton = false,
        };
        return dialog.ShowDialog() == DialogResult.OK ? dialog.SelectedPath : null;
    }

    public string? PickImage()
    {
        using var dialog = new OpenFileDialog
        {
            Title = "选择图标图片",
            Filter = "图片 (*.png;*.ico;*.jpg;*.jpeg)|*.png;*.ico;*.jpg;*.jpeg|所有文件 (*.*)|*.*",
            CheckFileExists = true,
        };
        return dialog.ShowDialog() == DialogResult.OK ? dialog.FileName : null;
    }
}
