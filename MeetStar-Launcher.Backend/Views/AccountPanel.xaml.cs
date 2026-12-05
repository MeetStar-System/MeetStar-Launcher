using System.Collections.ObjectModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media.Animation;
using System.Windows.Threading;
using MeetStar_Launcher.Backend.Resources;
using MeetStar_Launcher.Backend.Services;
using MeetStar_Launcher.Backend.ViewModels;

namespace MeetStar_Launcher.Backend.Views;

/// <summary>
/// 账户抽屉。开合只看视图模型的 <see cref="MainViewModel.IsAccountOpen"/>：
/// 标题栏按钮切它，抽屉自己只负责呈现与关闭。
///
/// 打开时按登录态拉一遍 bindings / newsletter；Epic 设备码弹层自己轮询 status，
/// 关闭弹层时若仍在授权中就向模块报取消——旧前端同一套行为。
/// </summary>
public partial class AccountPanel : UserControl
{
    private bool _animating;

    /// <summary>Epic 授权轮询定时器。弹层只在打开期间轮询，关闭即停。</summary>
    private DispatcherTimer? _epicTimer;

    /// <summary>Epic 设备码剩余有效秒数；轮询时递减显示。</summary>
    private int _epicExpiresIn;

    /// <summary>乐观更新的订阅状态：切换失败时回退到这个值。</summary>
    private bool _newsletterSubscribed;

    private bool _newsletterLoaded;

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
        AuthPanel.Visibility = available && !signedIn ? Visibility.Visible : Visibility.Collapsed;
        SignedInPanel.Visibility = available && signedIn ? Visibility.Visible : Visibility.Collapsed;

        AuthError.Visibility = Visibility.Collapsed;
        SignedInError.Visibility = Visibility.Collapsed;

        if (!available) return;

        if (signedIn)
        {
            PasswordBox.Clear();
            RefreshCountryLine(vm);
            _ = LoadBindingsAsync(vm);
            _ = LoadNewsletterAsync(vm);
            return;
        }

        if (AuthTabs.SelectedIndex < 0) AuthTabs.SelectedIndex = 0;
        EmailBox.Focus();
    }

    /// <summary>资料卡里补一行国家/地区（有才显示）。语言切换后重开抽屉会按新语言显示。</summary>
    private void RefreshCountryLine(MainViewModel vm)
    {
        var country = vm.AccountProfile?.Country;
        if (string.IsNullOrWhiteSpace(country))
        {
            ProfileCountry.Visibility = Visibility.Collapsed;
            return;
        }

        string display;
        try
        {
            display = new System.Globalization.RegionInfo(country).DisplayName;
        }
        catch (ArgumentException)
        {
            display = country;
        }

        ProfileCountry.Text = $"{Strings.Account_Fields_Country}: {display}";
        ProfileCountry.Visibility = Visibility.Visible;
    }

    // ───────────────────────── 登录 / 注册 ─────────────────────────

    private void OnAuthTabChanged(object sender, SelectionChangedEventArgs e)
    {
        if (AuthTabs.SelectedIndex < 0) return;

        SignInForm.Visibility = AuthTabs.SelectedIndex == 0 ? Visibility.Visible : Visibility.Collapsed;
        RegisterForm.Visibility = AuthTabs.SelectedIndex == 1 ? Visibility.Visible : Visibility.Collapsed;
        AuthError.Visibility = Visibility.Collapsed;
    }

    private async void OnSignIn(object sender, RoutedEventArgs e)
    {
        var vm = Vm;
        if (vm is null) return;

        var email = EmailBox.Text.Trim();
        if (email.Length == 0)
        {
            ShowAuthError(Strings.Account_Fields_Email);
            return;
        }

        if (PasswordBox.Password.Length == 0)
        {
            ShowAuthError(Strings.Account_Fields_Password);
            return;
        }

        SignInButton.IsEnabled = false;
        SignInButton.Content = Strings.Common_Loading;
        AuthError.Visibility = Visibility.Collapsed;

        try
        {
            await vm.SignInAsync(email, PasswordBox.Password, RememberBox.IsChecked == true);
            PasswordBox.Clear();
            Populate(vm);
        }
        catch (AccountFault fault)
        {
            ShowAuthError(FaultMessage(fault));
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.Net.Http.HttpRequestException
                                       or TaskCanceledException or TimeoutException)
        {
            ShowAuthError(ex.Message);
        }
        finally
        {
            SignInButton.IsEnabled = true;
            SignInButton.Content = Strings.Account_Actions_SignIn;
        }
    }

    private async void OnRegister(object sender, RoutedEventArgs e)
    {
        var vm = Vm;
        if (vm is null) return;

        var email = RegEmailBox.Text.Trim();
        var password = RegPasswordBox.Password;
        var confirm = RegConfirmBox.Password;
        var country = (CountryBox.SelectedItem as CountryOptions.Option)?.Value ?? string.Empty;
        var birth = BirthPicker.SelectedDate;

        if (email.Length == 0)
        {
            ShowAuthError(Strings.Account_Fields_Email);
            return;
        }

        if (password.Length < 8)
        {
            ShowAuthError(Strings.Account_Errors_PasswordTooShort);
            return;
        }

        if (password != confirm)
        {
            MismatchText.Visibility = Visibility.Visible;
            ShowAuthError(Strings.Account_Errors_PasswordMismatch);
            return;
        }

        MismatchText.Visibility = Visibility.Collapsed;

        if (country.Length == 0)
        {
            ShowAuthError(Strings.Account_Fields_CountryPlaceholder);
            return;
        }

        if (birth is null)
        {
            ShowAuthError(Strings.Account_Fields_DateOfBirth);
            return;
        }

        RegisterButton.IsEnabled = false;
        RegisterButton.Content = Strings.Common_Loading;
        AuthError.Visibility = Visibility.Collapsed;

        try
        {
            await vm.RegisterAsync(
                email, password, country, birth.Value.ToString("yyyy-MM-dd"),
                MarketingBox.IsChecked == true);

            // 注册成功转登录页并预填邮箱；提示走 toast（旧前端同行为）
            RegPasswordBox.Clear();
            RegConfirmBox.Clear();
            AuthTabs.SelectedIndex = 0;
            EmailBox.Text = email;
            PasswordBox.Focus();
            vm.Notify(Strings.Account_Notice_Registered);
        }
        catch (AccountFault fault)
        {
            ShowAuthError(FaultMessage(fault));
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.Net.Http.HttpRequestException
                                       or TaskCanceledException or TimeoutException)
        {
            ShowAuthError(ex.Message);
        }
        finally
        {
            RegisterButton.IsEnabled = true;
            RegisterButton.Content = Strings.Account_Actions_CreateAccount;
        }
    }

    private void OnRegConfirmChanged(object sender, RoutedEventArgs e)
    {
        // 实时提示两次密码是否一致；为空时不提示，不打扰填写过程
        if (RegConfirmBox.Password.Length == 0 || RegPasswordBox.Password.Length == 0)
        {
            MismatchText.Visibility = Visibility.Collapsed;
            return;
        }

        MismatchText.Visibility = RegConfirmBox.Password == RegPasswordBox.Password
            ? Visibility.Collapsed
            : Visibility.Visible;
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
            ShowSignedInError(FaultMessage(fault));
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.IO.IOException)
        {
            ShowSignedInError(ex.Message);
        }
    }

    // ───────────────────────── 三方绑定 ─────────────────────────

    private sealed class BindingRow
    {
        public required PlatformBindingDto Binding { get; init; }

        public PlatformStatusDto? Status { get; set; }
    }

    private async Task LoadBindingsAsync(MainViewModel vm)
    {
        try
        {
            var bindings = await vm.GetBindingsAsync();
            var statuses = await vm.GetPlatformStatusesAsync();

            var rows = new List<BindingRow>();

            foreach (var binding in bindings ?? [])
            {
                rows.Add(new BindingRow
                {
                    Binding = binding,
                    Status = statuses?.FirstOrDefault(s =>
                        string.Equals(s.Platform, binding.Platform, StringComparison.OrdinalIgnoreCase)),
                });
            }

            BuildBindingsUi(rows);
        }
        catch (AccountFault fault)
        {
            ShowSignedInError(FaultMessage(fault));
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.Net.Http.HttpRequestException)
        {
            ShowSignedInError(ex.Message);
        }
    }

    /// <summary>按 rows 重建绑定区。平台名固定 steam/epic 两种，图形与文案都按平台分支。</summary>
    private void BuildBindingsUi(List<BindingRow> rows)
    {
        BindingsHost.Children.Clear();

        foreach (var row in rows)
        {
            var platform = row.Binding.Platform.ToLowerInvariant();
            var isSteam = platform == "steam";

            var line = new Grid { Margin = new Thickness(0, 4, 0, 4) };
            line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            line.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            line.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            // 平台徽标
            var emblem = new Border
            {
                Width = 30,
                Height = 30,
                CornerRadius = new CornerRadius(6),
                Background = (System.Windows.Media.Brush)FindResource("Brush.FaceSunken"),
                BorderBrush = (System.Windows.Media.Brush)FindResource("Brush.Line"),
                BorderThickness = new Thickness(1),
            };
            var glyph = new Controls.IconGlyph
            {
                Kind = isSteam ? "device-gamepad-2" : "rocket",
                Size = 16,
                Foreground = (System.Windows.Media.Brush)FindResource("Brush.Ink2"),
            };
            emblem.Child = glyph;
            Grid.SetColumn(emblem, 0);

            // 名称与状态
            var textCol = new StackPanel { VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(10, 0, 8, 0) };
            var nameText = new TextBlock
            {
                Style = (Style)FindResource("Text.Body"),
                Text = isSteam ? "Steam" : "Epic Games",
            };
            var stateText = new TextBlock
            {
                Style = (Style)FindResource("Text.Meta"),
                Margin = new Thickness(0, 2, 0, 0),
                Foreground = (System.Windows.Media.Brush)FindResource("Brush.Ink3"),
                TextWrapping = TextWrapping.Wrap,
            };
            textCol.Children.Add(nameText);
            textCol.Children.Add(stateText);
            Grid.SetColumn(textCol, 1);

            line.Children.Add(emblem);
            line.Children.Add(textCol);

            // 右侧动作按钮
            var action = new Button { VerticalAlignment = VerticalAlignment.Center };
            var steamPickerHost = new StackPanel { Visibility = Visibility.Collapsed };

            if (row.Binding.Linked)
            {
                stateText.Text = string.IsNullOrWhiteSpace(row.Binding.PlatformUserId)
                    ? Strings.Account_Bindings_Linked(string.Empty).TrimEnd()
                    : Strings.Account_Bindings_Linked(row.Binding.PlatformUserId);
                stateText.Foreground = (System.Windows.Media.Brush)FindResource("Brush.AccentText");

                action.Style = (Style)FindResource("Button.SmallGhost");
                action.Content = Strings.Account_Bindings_Unbind;
                action.Click += async (_, _) => await UnbindAsync(platform);
                Grid.SetColumn(action, 2);
                line.Children.Add(action);
            }
            else
            {
                var reason = row.Status is { Ready: false } && !string.IsNullOrWhiteSpace(row.Status.Reason)
                    ? row.Status.Reason
                    : Strings.Account_Bindings_Unlinked;
                stateText.Text = reason;

                if (row.Status is { Ready: false })
                {
                    // 平台不可用：按钮换成禁用态说明，点了也只会得到模块的错误
                    action.Style = (Style)FindResource("Button.SmallGhost");
                    action.IsEnabled = false;
                    action.Content = Strings.Account_Notice_PlatformUnavailable(
                        isSteam ? "Steam" : "Epic Games");
                    action.ToolTip = row.Status.Reason;
                }
                else if (isSteam)
                {
                    action.Style = (Style)FindResource("Button.Small");
                    action.Content = Strings.Account_Bindings_Bind;
                    action.Click += async (_, _) => await BindSteamAsync(steamPickerHost);
                }
                else
                {
                    action.Style = (Style)FindResource("Button.Small");
                    action.Content = Strings.Account_Bindings_Bind;
                    action.Click += (_, _) => OpenEpicOverlay();
                }

                Grid.SetColumn(action, 2);
                line.Children.Add(action);
            }

            var wrap = new StackPanel();
            wrap.Children.Add(line);
            wrap.Children.Add(steamPickerHost);
            BindingsHost.Children.Add(wrap);
        }
    }

    private async Task UnbindAsync(string platform)
    {
        var vm = Vm;
        if (vm is null) return;

        try
        {
            await vm.UnbindPlatformAsync(platform);
            vm.Notify(Strings.Account_Notice_Unbound(platform));
            await LoadBindingsAsync(vm);
        }
        catch (AccountFault fault)
        {
            ShowSignedInError(FaultMessage(fault));
        }
    }

    private async Task BindSteamAsync(StackPanel pickerHost)
    {
        var vm = Vm;
        if (vm is null) return;

        try
        {
            var list = await vm.GetSteamGamesAsync();
            if (list is { Count: > 0 })
            {
                // 多款游戏：展开一行选择 chip，选中哪款就带哪个 appId 出票据
                ShowSteamPicker(pickerHost, list, async appId =>
                {
                    await vm.BindPlatformAsync("steam", appId);
                    vm.Notify(Strings.Account_Notice_Bound("Steam"));
                    pickerHost.Visibility = Visibility.Collapsed;
                    await LoadBindingsAsync(vm);
                });
                pickerHost.Visibility = Visibility.Visible;
            }
            else
            {
                await vm.BindPlatformAsync("steam");
                vm.Notify(Strings.Account_Notice_Bound("Steam"));
                await LoadBindingsAsync(vm);
            }
        }
        catch (AccountFault fault)
        {
            ShowSignedInError(FaultMessage(fault));
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.Net.Http.HttpRequestException)
        {
            ShowSignedInError(ex.Message);
        }
    }

    /// <summary>Steam 游戏选择行：一行 chip 按钮，每颗对应一款本机游戏。</summary>
    private void ShowSteamPicker(
        StackPanel host, List<SteamGameDto> games, Func<int, Task> onPick)
    {
        host.Children.Clear();

        var label = new TextBlock
        {
            Style = (Style)FindResource("Text.Meta"),
            Margin = new Thickness(40, 4, 0, 4),
            Foreground = (System.Windows.Media.Brush)FindResource("Brush.Ink3"),
            Text = Strings.Account_Bindings_SteamGame,
        };
        host.Children.Add(label);

        var row = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(40, 0, 0, 6) };
        foreach (var game in games.Take(6))
        {
            var chip = new Button
            {
                Style = (Style)FindResource("Button.Small"),
                Margin = new Thickness(0, 0, 6, 0),
                Content = game.Name,
                ToolTip = $"{game.AppId}: {game.InstallDir}",
            };
            var appId = game.AppId;
            chip.Click += async (_, _) => await onPick(appId);
            row.Children.Add(chip);
        }

        host.Children.Add(row);
    }

    // ───────────────────────── Epic 设备码 ─────────────────────────

    private async void OpenEpicOverlay()
    {
        var vm = Vm;
        if (vm is null) return;

        EpicOverlay.Visibility = Visibility.Visible;
        EpicStatusText.Text = Strings.Common_Loading;
        EpicCodeBox.Text = string.Empty;

        try
        {
            var device = await vm.BeginEpicAsync();
            if (device is null)
            {
                EpicStatusText.Text = Strings.Account_Epic_Failed;
                return;
            }

            EpicCodeBox.Text = device.UserCode;
            _epicExpiresIn = device.ExpiresIn > 0 ? device.ExpiresIn : 300;
            EpicStatusText.Text = Strings.Account_Epic_Waiting(_epicExpiresIn);

            // 直接打开验证页（旧前端默认就开）；用户仍可点「重新打开页面」
            await vm.OpenEpicPageAsync();

            StartEpicPolling();
        }
        catch (AccountFault fault)
        {
            EpicOverlay.Visibility = Visibility.Collapsed;
            ShowSignedInError(FaultMessage(fault));
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.Net.Http.HttpRequestException)
        {
            EpicOverlay.Visibility = Visibility.Collapsed;
            ShowSignedInError(ex.Message);
        }
    }

    private void StartEpicPolling()
    {
        StopEpicPolling();

        _epicTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2.5) };
        _epicTimer.Tick += async (_, _) => await PollEpicStatusAsync();
        _epicTimer.Start();
    }

    private void StopEpicPolling()
    {
        if (_epicTimer is null) return;

        _epicTimer.Stop();
        _epicTimer = null;
    }

    private async Task PollEpicStatusAsync()
    {
        var vm = Vm;
        if (vm is null || EpicOverlay.Visibility != Visibility.Visible)
        {
            StopEpicPolling();
            return;
        }

        _epicExpiresIn = Math.Max(0, _epicExpiresIn - 3);
        EpicStatusText.Text = Strings.Account_Epic_Waiting(_epicExpiresIn);

        try
        {
            var status = await vm.GetEpicStatusAsync();
            switch (status?.State)
            {
                case "succeeded":
                    StopEpicPolling();
                    EpicOverlay.Visibility = Visibility.Collapsed;
                    vm.Notify(Strings.Account_Notice_EpicBound);
                    await LoadBindingsAsync(vm);
                    break;

                case "failed":
                    StopEpicPolling();
                    EpicStatusText.Text = string.IsNullOrWhiteSpace(status.Message)
                        ? Strings.Account_Epic_Failed
                        : status.Message;
                    break;
            }
        }
        catch (AccountFault fault) when (fault.IsUnavailable)
        {
            StopEpicPolling();
        }
        catch (AccountFault)
        {
            // 单次轮询失败不终止：设备码流程本来就是长轮询，网络抖动留给下一轮
        }
    }

    private async void OnEpicOpen(object sender, RoutedEventArgs e)
    {
        var vm = Vm;
        if (vm is null) return;

        try
        {
            await vm.OpenEpicPageAsync();
        }
        catch (AccountFault fault)
        {
            ShowSignedInError(FaultMessage(fault));
        }
    }

    private async void OnEpicCancel(object sender, RoutedEventArgs e)
    {
        var vm = Vm;
        if (vm is null) return;

        StopEpicPolling();
        EpicOverlay.Visibility = Visibility.Collapsed;

        // 关闭时若授权仍在进行，向模块报取消，避免后台轮询继续挂着
        try
        {
            var status = await vm.GetEpicStatusAsync();
            if (status?.State == "pending") await vm.CancelEpicAsync();
        }
        catch (AccountFault)
        {
            // 状态查不到就无从取消：模块在下一轮设备码过期后自行回收
        }
    }

    private void OnEpicClose(object sender, RoutedEventArgs e) => OnEpicCancel(sender, e);

    // ───────────────────────── 邮件订阅 ─────────────────────────

    private async Task LoadNewsletterAsync(MainViewModel vm)
    {
        try
        {
            var subscribed = await vm.GetNewsletterAsync();
            _newsletterSubscribed = subscribed == true;
            _newsletterLoaded = subscribed is not null;
            NewsletterSwitch.IsChecked = _newsletterSubscribed;
            RefreshNewsletterLabel();
        }
        catch (AccountFault fault)
        {
            _newsletterLoaded = false;
            NewsletterSwitch.IsChecked = false;
            RefreshNewsletterLabel();
            ShowSignedInError(FaultMessage(fault));
        }
    }

    private void RefreshNewsletterLabel() =>
        NewsletterState.Text = _newsletterSubscribed
            ? Strings.Account_Newsletter_Subscribed
            : Strings.Account_Newsletter_Unsubscribed;

    private async void OnNewsletterToggle(object sender, RoutedEventArgs e)
    {
        var vm = Vm;
        if (vm is null || !_newsletterLoaded) return;

        var next = NewsletterSwitch.IsChecked == true;
        if (next == _newsletterSubscribed) return;

        // 乐观更新：先切界面，失败回退。旧前端同一套行为。
        NewsletterSwitch.IsEnabled = false;
        try
        {
            await vm.SetNewsletterAsync(next);
            _newsletterSubscribed = next;
            RefreshNewsletterLabel();
            vm.Notify(next
                ? Strings.Account_Notice_NewsletterSubscribed
                : Strings.Account_Notice_NewsletterUnsubscribed);
        }
        catch (AccountFault fault)
        {
            NewsletterSwitch.IsChecked = _newsletterSubscribed;
            ShowSignedInError(FaultMessage(fault));
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.Net.Http.HttpRequestException)
        {
            NewsletterSwitch.IsChecked = _newsletterSubscribed;
            ShowSignedInError(ex.Message);
        }
        finally
        {
            NewsletterSwitch.IsEnabled = true;
        }
    }

    // ───────────────────────── EULA ─────────────────────────

    private async void OnOpenEula(object sender, MouseButtonEventArgs e)
    {
        var vm = Vm;
        var window = Window.GetWindow(this);
        if (vm is null || window is null) return;

        var eula = await vm.GetEulaAsync();
        var dialog = ((MainWindow)window).EulaDialog;
        dialog.Show(
            eula?.Title ?? Strings.Account_Legal_Eula,
            eula?.Version,
            eula?.Body,
            Strings.Account_Legal_Empty);
        dialog.RefreshBlur();
    }

    // ───────────────────────── 关闭与错误 ─────────────────────────

    private void OnScrimDown(object sender, MouseButtonEventArgs e)
    {
        e.Handled = true;
        Close();
    }

    private void OnClose(object sender, RoutedEventArgs e) => Close();

    private void Close()
    {
        StopEpicPolling();
        EpicOverlay.Visibility = Visibility.Collapsed;

        if (Vm is { } vm) vm.IsAccountOpen = false;
        else Root.Visibility = Visibility.Collapsed;
    }

    /// <summary>Esc：Epic 弹层开着先关它，再按才关抽屉。</summary>
    protected override void OnPreviewKeyDown(KeyEventArgs e)
    {
        base.OnPreviewKeyDown(e);

        if (!IsOpen) return;

        if (e.Key == Key.Escape)
        {
            if (EpicOverlay.Visibility == Visibility.Visible)
            {
                OnEpicCancel(this, e);
            }
            else
            {
                Close();
            }

            e.Handled = true;
        }
        else if (e.Key == Key.Enter && EpicOverlay.Visibility != Visibility.Visible
                 && AuthPanel.Visibility == Visibility.Visible
                 && SignInForm.Visibility == Visibility.Visible
                 && Keyboard.FocusedElement is not Button)
        {
            OnSignIn(this, e);
            e.Handled = true;
        }
    }

    private void ShowAuthError(string message)
    {
        AuthError.Text = message;
        AuthError.Visibility = Visibility.Visible;
    }

    private void ShowSignedInError(string message)
    {
        SignedInError.Text = message;
        SignedInError.Visibility = Visibility.Visible;
    }

    /// <summary>错误码 → 面向用户的文案。按码分支，不看 message 文本。</summary>
    private static string FaultMessage(AccountFault fault) => fault.Code switch
    {
        "ACCOUNT_INVALID_CREDENTIALS" => Strings.Account_Errors_InvalidCredentials,
        "ACCOUNT_SESSION_EXPIRED" => Strings.Account_Errors_SessionExpired,
        "ACCOUNT_NETWORK" => Strings.Account_Errors_Network,
        "ACCOUNT_VERIFICATION_REQUIRED" => Strings.Account_Errors_VerificationRequired,
        "ACCOUNT_UNSUPPORTED" => Strings.Account_Errors_Unsupported,
        "ACCOUNT_STORAGE" => Strings.Account_Errors_Storage,
        "ACCOUNT_UNAVAILABLE" => Strings.Account_Errors_Unavailable,
        "ACCOUNT_SERVER" => Strings.Account_Errors_Network,
        _ => fault.Message,
    };
}
