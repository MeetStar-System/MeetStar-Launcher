using System.Windows;
using System.Windows.Controls;
using System.Windows.Media.Animation;
using MeetStar_Launcher.Backend.Services;
using MeetStar_Launcher.Backend.ViewModels;

namespace MeetStar_Launcher.Backend.Views;

/// <summary>
/// 账户抽屉。开合只看视图模型的 <see cref="MainViewModel.IsAccountOpen"/>：
/// 标题栏按钮切它，抽屉自己只负责呈现与关闭。
/// </summary>
public partial class AccountPanel : UserControl
{
    private bool _animating;

    public AccountPanel()
    {
        InitializeComponent();

        DataContextChanged += (_, _) => Hook();
        IsVisibleChanged += (_, _) => Refresh();
    }

    /// <summary>
    /// 开合状态挂在 <c>Root</c> 上，不挂在控件自身：
    /// 控件在窗口里一直存在，Root 才是那块遮罩 + 抽屉。挂到控件上会让 Root 的 Collapsed 永远盖住它。
    /// </summary>
    public bool IsOpen => Root.Visibility == Visibility.Visible;

    /// <summary>面板模糊的采样由窗口统一刷新。</summary>
    public void RefreshBlur() => Drawer.Refresh();

    private MainViewModel? Vm => DataContext as MainViewModel;

    private void Hook()
    {
        if (Vm is not { } vm) return;

        vm.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(MainViewModel.IsAccountOpen)) Refresh();
        };

        Refresh();
    }

    private void Refresh()
    {
        var vm = Vm;
        if (vm is null) return;

        var open = vm.IsAccountOpen;
        if (open == IsOpen) return;

        if (open)
        {
            Root.Visibility = Visibility.Visible;
            AnimateIn();
            Populate(vm);
        }
        else
        {
            AnimateOut();
        }
    }

    /// <summary>抽屉从右缘滑入并淡入。位移与透明度同时走，比只淡入更像一块面板被拉出来。</summary>
    private void AnimateIn()
    {
        if (_animating) return;

        _animating = true;
        var duration = new Duration(TimeSpan.FromMilliseconds(210));

        var slide = new DoubleAnimation(16, 0, duration)
        {
            EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut },
        };
        var fade = new DoubleAnimation(0, 1, duration)
        {
            EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut },
        };

        var transform = new System.Windows.Media.TranslateTransform(16, 0);
        Drawer.RenderTransform = transform;
        transform.BeginAnimation(System.Windows.Media.TranslateTransform.XProperty, slide);
        Drawer.BeginAnimation(OpacityProperty, fade);

        fade.Completed += (_, _) => _animating = false;
    }

    private void AnimateOut()
    {
        var duration = new Duration(TimeSpan.FromMilliseconds(110));

        var fade = new DoubleAnimation(Drawer.Opacity, 0, duration)
        {
            EasingFunction = new CubicEase { EasingMode = EasingMode.EaseIn },
        };

        fade.Completed += (_, _) =>
        {
            // 动画期间用户可能又点开了：那时不要再把它藏起来
            if (Vm?.IsAccountOpen == true) return;
            Root.Visibility = Visibility.Collapsed;
            Drawer.Opacity = 1;
        };

        Drawer.BeginAnimation(OpacityProperty, fade);
    }

    /// <summary>按登录态切换三块内容。模块缺席时优先显示不可用说明。</summary>
    private void Populate(MainViewModel vm)
    {
        var available = vm.IsAccountAvailable;
        var signedIn = vm.IsSignedIn;

        UnavailableNote.Visibility = available ? Visibility.Collapsed : Visibility.Visible;
        SignInForm.Visibility = available && !signedIn ? Visibility.Visible : Visibility.Collapsed;
        SignedInPanel.Visibility = available && signedIn ? Visibility.Visible : Visibility.Collapsed;

        ErrorText.Visibility = Visibility.Collapsed;
        if (!available) return;

        if (signedIn)
        {
            // 已登录时不需要再填表
            PasswordBox.Clear();
            return;
        }

        EmailBox.Focus();
    }

    private void OnScrimDown(object sender, System.Windows.Input.MouseButtonEventArgs e)
    {
        e.Handled = true;
        Close();
    }

    private void OnClose(object sender, RoutedEventArgs e) => Close();

    private void Close()
    {
        if (Vm is { } vm) vm.IsAccountOpen = false;
        else Root.Visibility = Visibility.Collapsed;
    }

    private async void OnSignIn(object sender, RoutedEventArgs e)
    {
        var vm = Vm;
        if (vm is null) return;

        var email = EmailBox.Text.Trim();
        if (email.Length == 0)
        {
            ShowError("请填写邮箱");
            return;
        }

        PasswordBox.Password.ToString();
        if (PasswordBox.Password.Length == 0)
        {
            ShowError("请填写密码");
            return;
        }

        SignInButton.IsEnabled = false;
        SignInButton.Content = "登录中…";
        ErrorText.Visibility = Visibility.Collapsed;

        try
        {
            await vm.SignInAsync(email, PasswordBox.Password, RememberBox.IsChecked == true);
            PasswordBox.Clear();
            Populate(vm);
        }
        catch (AccountFault fault)
        {
            ShowError(FaultMessage(fault));
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.Net.Http.HttpRequestException
                                       or TaskCanceledException or TimeoutException)
        {
            ShowError(ex.Message);
        }
        finally
        {
            SignInButton.IsEnabled = true;
            SignInButton.Content = "登录";
        }
    }

    private async void OnSignOut(object sender, RoutedEventArgs e)
    {
        var vm = Vm;
        if (vm is null) return;

        try
        {
            await vm.SignOutAsync();
            Populate(vm);
        }
        catch (AccountFault fault)
        {
            ShowError(FaultMessage(fault));
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.IO.IOException)
        {
            ShowError(ex.Message);
        }
    }

    /// <summary>错误码 → 面向用户的文案。按码分支，不看 message 文本。</summary>
    private static string FaultMessage(AccountFault fault) => fault.Code switch
    {
        "ACCOUNT_INVALID_CREDENTIALS" => "邮箱或密码不正确",
        "ACCOUNT_SESSION_EXPIRED" => "登录已过期，请重新登录",
        "ACCOUNT_NETWORK" => "网络不可用，请检查连接后重试",
        "ACCOUNT_VERIFICATION_REQUIRED" => "该账户需要额外验证，请先在 Paradox 官网完成验证",
        "ACCOUNT_UNSUPPORTED" => "当前环境不支持该操作",
        "ACCOUNT_STORAGE" => "本地登录状态读写失败",
        "ACCOUNT_UNAVAILABLE" => "当前构建未包含账户模块",
        "ACCOUNT_SERVER" => "服务器暂时不可用，请稍后重试",
        "INVALID_PARAMS" => "请检查填写的邮箱与密码",
        _ => fault.Message,
    };

    private void ShowError(string message)
    {
        ErrorText.Text = message;
        ErrorText.Visibility = Visibility.Visible;
    }
}
