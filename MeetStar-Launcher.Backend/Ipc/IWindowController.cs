namespace MeetStar_Launcher.Backend.Ipc;

/// <summary>
/// 窗口控制能力，由主窗体实现，IPC 层调用。
/// </summary>
public interface IWindowController
{
    public void MinimizeWindow();

    /// <summary>切换最大化/还原，返回切换后的状态（"maximized" 或 "normal"）。</summary>
    public string ToggleMaximizeWindow();

    public void CloseWindow();
}
