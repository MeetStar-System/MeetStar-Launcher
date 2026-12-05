using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;
using MeetStar_Launcher.Backend.Models;
using MeetStar_Launcher.Backend.Services;
using MeetStar_Launcher.Backend.Resources;
using MeetStar_Launcher.Backend.ViewModels;

namespace MeetStar_Launcher.Backend.Views;

/// <summary>
/// 添加 / 编辑 / 删除确认对话框合在一个控件里：
/// 三者都是「盖住主区问一件事」，拆成三个控件只会多三份遮罩、焦点与 Esc 处理。
/// </summary>
public partial class AppEditor : UserControl
{
    private GameItem? _editing;
    private bool _confirmingDelete;
    private bool _loading;

    public AppEditor()
    {
        InitializeComponent();
        DataContextChanged += (_, _) => { };
    }

    /// <summary>
    /// 开合状态挂在 <c>Root</c> 上，不挂在控件自身：
    /// 控件在窗口里一直存在，Root 才是那块遮罩 + 卡片。挂到控件上会让 Root 的 Collapsed 永远盖住它。
    /// </summary>
    public bool IsOpen => Root.Visibility == Visibility.Visible;

    /// <summary>面板模糊的采样由窗口统一刷新。</summary>
    public void RefreshBlur() => Dialog.Refresh();

    private MainViewModel? Vm => DataContext as MainViewModel;

    /// <summary>打开编辑对话框。传 null 表示新增。</summary>
    public void Open(GameItem? item)
    {
        _editing = item;
        _confirmingDelete = false;

        _loading = true;
        try
        {
            var source = item?.App;
            DialogTitle.Text = item is null ? Strings.Editor_AddTitle : Strings.Editor_EditTitle;
            NameBox.Text = source?.Name ?? string.Empty;
            ExecutableBox.Text = source?.ExecutablePath ?? string.Empty;
            ArgumentsBox.Text = source?.Arguments ?? string.Empty;
            WorkdirBox.Text = source?.WorkingDirectory ?? string.Empty;
            IconBox.Text = source?.IconPath ?? string.Empty;

            // 编辑已有应用时，可选字段有值就直接展开，避免「看不到自己填过什么」
            var hasMore = source is not null
                          && (!string.IsNullOrWhiteSpace(source.Arguments)
                              || !string.IsNullOrWhiteSpace(source.WorkingDirectory)
                              || !string.IsNullOrWhiteSpace(source.IconPath));
            SetMoreExpanded(hasMore);
        }
        finally
        {
            _loading = false;
        }

        FormPanel.Visibility = Visibility.Visible;
        ConfirmPanel.Visibility = Visibility.Collapsed;
        DeleteButton.Visibility = _editing is null ? Visibility.Collapsed : Visibility.Visible;
        SaveButton.Visibility = Visibility.Visible;
        ConfirmDeleteButton.Visibility = Visibility.Collapsed;

        NameError.Visibility = Visibility.Collapsed;
        UpdateIconPreview();
        Validate();

        Show();
        NameBox.Focus();
        NameBox.SelectAll();
    }

    /// <summary>打开删除确认。文案里带游戏名，删错一款游戏是不可撤销的。</summary>
    public void ConfirmDelete(string title, string body, GameItem item)
    {
        _editing = item;
        _confirmingDelete = true;

        DialogTitle.Text = title;
        ConfirmText.Text = body;

        FormPanel.Visibility = Visibility.Collapsed;
        ConfirmPanel.Visibility = Visibility.Visible;
        DeleteButton.Visibility = Visibility.Collapsed;
        SaveButton.Visibility = Visibility.Collapsed;
        ConfirmDeleteButton.Visibility = Visibility.Visible;

        Show();
        ConfirmDeleteButton.Focus();
    }

    private void Show()
    {
        Root.Visibility = Visibility.Visible;
        Dialog.Opacity = 0;
        Dialog.RenderTransform = new ScaleTransform(0.94, 0.94);

        var duration = new Duration(TimeSpan.FromMilliseconds(210));
        var ease = new System.Windows.Media.Animation.CubicEase { EasingMode = System.Windows.Media.Animation.EasingMode.EaseOut };

        Dialog.BeginAnimation(OpacityProperty, new DoubleAnimation(0, 1, duration)
        {
            EasingFunction = ease,
        });

        var scaleX = new DoubleAnimation(0.94, 1, duration) { EasingFunction = ease };
        var scaleY = new DoubleAnimation(0.94, 1, duration) { EasingFunction = ease };
        ((ScaleTransform)Dialog.RenderTransform).BeginAnimation(ScaleTransform.ScaleXProperty, scaleX);
        ((ScaleTransform)Dialog.RenderTransform).BeginAnimation(ScaleTransform.ScaleYProperty, scaleY);
    }

    private void Close()
    {
        Root.Visibility = Visibility.Collapsed;
        _editing = null;
        _confirmingDelete = false;
    }

    private void OnScrimDown(object sender, System.Windows.Input.MouseButtonEventArgs e)
    {
        e.Handled = true;
        Close();
    }

    private void OnCancel(object sender, RoutedEventArgs e) => Close();

    // ───────────────────────── 可选字段折叠 ─────────────────────────

    private void OnToggleMore(object sender, RoutedEventArgs e) =>
        SetMoreExpanded(MorePanel.Visibility != Visibility.Visible);

    private void SetMoreExpanded(bool expanded)
    {
        MorePanel.Visibility = expanded ? Visibility.Visible : Visibility.Collapsed;
        MoreChevron.RenderTransform = expanded
            ? new RotateTransform(90)
            : Transform.Identity;
        MoreToggle.ToolTip = expanded ? null : Strings.Editor_MoreOptionsHint;
    }

    // ───────────────────────── 浏览 ─────────────────────────

    private void OnBrowseExecutable(object sender, RoutedEventArgs e)
    {
        var path = Vm?.PickExecutable();
        if (path is null) return;

        ExecutableBox.Text = path;
        Validate();
    }

    private void OnBrowseWorkdir(object sender, RoutedEventArgs e)
    {
        var path = Vm?.PickFolder();
        if (path is null) return;

        WorkdirBox.Text = path;
    }

    private void OnBrowseIcon(object sender, RoutedEventArgs e)
    {
        var path = Vm?.PickIcon();
        if (path is null) return;

        IconBox.Text = path;
        UpdateIconPreview();
    }

    private void OnIconChanged(object sender, TextChangedEventArgs e) => UpdateIconPreview();

    private void UpdateIconPreview()
    {
        var image = AvatarService.TryLoadImage(IconBox.Text.Trim());
        IconPreview.Source = image;
        IconPreview.Visibility = image is null ? Visibility.Collapsed : Visibility.Visible;
        IconFallback.Visibility = image is null ? Visibility.Visible : Visibility.Collapsed;
    }

    // ───────────────────────── 校验 ─────────────────────────

    private void OnNameChanged(object sender, TextChangedEventArgs e) => Validate();

    /// <summary>
    /// 名字是唯一键：新增时重名要立刻报错，编辑时允许保持自己的名字。
    /// 保存按钮的可执行性也在这里定，避免点下去才提示。
    /// </summary>
    private void Validate()
    {
        if (_loading || SaveButton is null) return;

        var name = NameBox.Text.Trim();
        var executable = ExecutableBox.Text.Trim();

        var duplicate = _editing is null
                        && name.Length > 0
                        && (Vm?.Games.Any(item => string.Equals(item.Name, name, StringComparison.Ordinal)) ?? false);

        NameError.Text = duplicate ? Strings.Editor_NameTaken : string.Empty;
        NameError.Visibility = duplicate ? Visibility.Visible : Visibility.Collapsed;

        SaveButton.IsEnabled = name.Length > 0 && executable.Length > 0 && !duplicate;
    }

    // ───────────────────────── 保存与删除 ─────────────────────────

    private void OnSave(object sender, RoutedEventArgs e)
    {
        var vm = Vm;
        if (vm is null) return;

        var app = new LauncherApp
        {
            Name = NameBox.Text.Trim(),
            ExecutablePath = ExecutableBox.Text.Trim(),
            Arguments = Trimmed(ArgumentsBox.Text),
            WorkingDirectory = Trimmed(WorkdirBox.Text),
            IconPath = Trimmed(IconBox.Text),
        };

        if (app.Name.Length == 0 || app.ExecutablePath.Length == 0) return;

        vm.CommitEdit(app, _editing?.Name);
        Close();
    }

    private static string? Trimmed(string text)
    {
        var value = text.Trim();
        return value.Length == 0 ? null : value;
    }

    private void OnDelete(object sender, RoutedEventArgs e)
    {
        if (_editing is null) return;

        // 编辑框里的「移除」直接进确认：两步，删错不可撤销
        Vm?.RequestDeleteFor(_editing);
        Close();
    }

    private void OnConfirmDelete(object sender, RoutedEventArgs e)
    {
        if (_editing is null) return;

        Vm?.CommitDelete(_editing.Name);
        Close();
    }

    /// <summary>Esc 关闭。遮罩与卡片都盖在窗口上，焦点在对话框内时 Esc 才有效。</summary>
    protected override void OnPreviewKeyDown(System.Windows.Input.KeyEventArgs e)
    {
        base.OnPreviewKeyDown(e);

        if (!IsOpen) return;

        if (e.Key == System.Windows.Input.Key.Escape)
        {
            Close();
            e.Handled = true;
            return;
        }

        // 回车提交：只在输入框里生效，避免在「浏览」按钮上回车误触发
        if (e.Key == System.Windows.Input.Key.Enter && !_confirmingDelete)
        {
            if (System.Windows.Input.Keyboard.FocusedElement is TextBox)
            {
                if (SaveButton.IsEnabled) OnSave(this, new RoutedEventArgs());
                e.Handled = true;
            }
        }
    }
}
