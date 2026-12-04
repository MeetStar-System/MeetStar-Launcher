using System.Collections.ObjectModel;
using System.Windows.Threading;
using MeetStar_Launcher.Backend.ViewModels;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>一条提示。文案在入队时就定好，语言切换不影响已弹出的条目。</summary>
public sealed class ToastItem(string message, bool dismissible) : ObservableObject
{
    public string Message { get; } = message;

    /// <summary>带操作按钮的错误提示停留在屏幕上直到用户处理，其余自动消失。</summary>
    public bool Dismissible { get; } = dismissible;
}

/// <summary>
/// 轻量提示队列：同一时刻最多留 3 条，避免连续失败时刷满屏幕。
/// 界面绑定 <see cref="Items"/>，每条到点自己移除。
/// </summary>
public sealed class ToastService
{
    private const int MaxItems = 3;

    private readonly DispatcherTimer _timer = new();

    public ObservableCollection<ToastItem> Items { get; } = [];

    /// <summary>入队一条提示。普通提示 2.6 秒消失，可操作的停留 6 秒。</summary>
    public void Notify(string message, bool dismissible = false)
    {
        if (string.IsNullOrWhiteSpace(message)) return;

        var item = new ToastItem(message, dismissible);
        Items.Add(item);
        while (Items.Count > MaxItems) Items.RemoveAt(0);

        var lifetime = TimeSpan.FromMilliseconds(dismissible ? 6000 : 2600);
        var timer = new DispatcherTimer(DispatcherPriority.Background) { Interval = lifetime };
        timer.Tick += (_, _) =>
        {
            timer.Stop();
            Dismiss(item);
        };

        timer.Start();
    }

    public void Dismiss(ToastItem item) => Items.Remove(item);

    public void Clear() => Items.Clear();
}
