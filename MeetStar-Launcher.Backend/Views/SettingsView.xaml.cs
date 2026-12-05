using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using MeetStar_Launcher.Backend.Resources;
using MeetStar_Launcher.Backend.Services;
using MeetStar_Launcher.Backend.Theming;
using MeetStar_Launcher.Backend.ViewModels;

namespace MeetStar_Launcher.Backend.Views;

/// <summary>
/// 设置页。四块内容共用一个右侧面板，靠 <see cref="Visibility"/> 切换。
///
/// 所有写入都走 <see cref="MainViewModel"/>（它再转给 AppearanceService）：
/// 这一层不直接改设置对象，否则「落盘 + 重算资源 + 通知窗口」这三步会有遗漏。
/// </summary>
public partial class SettingsView : UserControl
{
    /// <summary>
    /// 初始化期间抑制控件事件。
    /// 控件初始值由代码写入，不抑制的话每次打开设置页都会把当前值当成「用户改动」再存一遍，
    /// 强调整色这类派生成设置会在启动时被反复重算。
    /// </summary>
    private bool _loading;

    /// <summary>
    /// 当前显示的分区。它与可见性一起构成界面对「现在显示哪一块」的唯一权威：
    /// 设置文件只在同步时喂进来，之后由它判断这次点击有没有真的换分区。
    /// </summary>
    private string _section = "theme";

    /// <summary>
    /// 程序回填 <c>IsChecked</c> 期间为 true。代码改选中项同样会触发 <c>Checked</c>，
    /// 不拦的话回填会重新进入分区切换，把用户刚点的分区拨回去。
    /// </summary>
    private bool _syncingNav;

    private readonly List<Border> _accentSwatches = [];

    public SettingsView()
    {
        InitializeComponent();

        Loaded += OnLoaded;
        DataContextChanged += (_, _) => SyncFromSettings();

        // 设置页在 XAML 里常驻，靠 Visibility 显隐，离开再回来不会重新触发 Loaded。
        // 不在这里补一次，回到设置页时停的是上次内存里的滚动位置与控件值。
        IsVisibleChanged += (_, e) =>
        {
            if (e.NewValue is true) SyncFromSettings();
        };
    }

    private MainViewModel? Vm => DataContext as MainViewModel;

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        BuildAccentRow();
        SyncFromSettings();
    }

    /// <summary>面板模糊的采样由窗口统一刷新。</summary>
    public void RefreshBlur() => Surface.Refresh();

    /// <summary>
    /// 把当前设置回填到控件。打开设置页、切换明暗、语言变化后都要走一次。
    ///
    /// <c>_loading</c> 只抑制「用户改动」这一类写入，分区显示必须照常落定：
    /// 回填时把 <c>IsChecked</c> 设成与设置一致的值，RadioButton 不会触发 <c>Checked</c>，
    /// 所以分割面板要在这里主动显示一次，否则内容区会停在上一个分区。
    /// </summary>
    public void SyncFromSettings()
    {
        var vm = Vm;
        if (vm is null) return;

        _loading = true;
        try
        {
            var settings = vm.Settings;

            ThemeList.SelectedIndex = vm.IsDark ? 1 : 0;
            SurfaceList.SelectedIndex = vm.Surface == WindowSurface.Opaque ? 1 : 0;
            MaterialList.SelectedIndex = vm.Material switch
            {
                MaterialKind.Frosted => 1,
                MaterialKind.Solid => 2,
                _ => 0,
            };

            BackgroundList.SelectedIndex = ThemeEnumNames.ParseBackground(settings.BackgroundKind) switch
            {
                BackgroundKind.None => 0,
                BackgroundKind.Image => 2,
                _ => 1,
            };

            OpacitySlider.Value = settings.BackgroundOpacity;
            DimSlider.Value = settings.BackgroundDim;
            BlurSlider.Value = settings.BackgroundBlur;
            UpdateTuningLabels();
            UpdateBackgroundPanels();

            HomeArtSwitch.IsChecked = settings.HomeArt;
            ScanOnStartSwitch.IsChecked = settings.ScanOnStart;

            HomeTitleBox.Text = settings.HomeTitle;
            HomeTaglineBox.Text = settings.HomeTagline;

            LanguageList.SelectedIndex = settings.Locale.StartsWith("zh", StringComparison.OrdinalIgnoreCase)
                ? 0
                : 1;

            VersionText.Text = vm.AppVersion;

            RefreshWallpaperPreview();
            RefreshAccentSelection();
            SyncNavFromSettings(settings.SettingsSection);
        }
        finally
        {
            _loading = false;
        }
    }

    /// <summary>
    /// 恢复到上次停留的分区，并把内容区落定到同一分区。
    ///
    /// 这里是「屏幕同步」而不是「用户操作」：落定选中行与内容区，不写设置文件。
    /// 选中行由代码改成同一个值时 WPF 不触发 <c>Checked</c>，所以内容区必须在这里
    /// 主动显隐一次——只靠 <c>Checked</c> 的副作用改可见性时，
    /// 「设置里的分区恰好与已勾选的行相同」这一拍不会有任何事件，内容区就停在原处。
    /// </summary>
    private void SyncNavFromSettings(string section)
    {
        _section = NormalizeSection(section);

        if (!IsNavReady) return;

        SelectNavRow(_section);
        ApplySectionVisibility(_section);
    }

    /// <summary>
    /// 用户的点击路径。四个 RadioButton 共用它，靠 <c>Tag</c> 区分分区。
    /// </summary>
    private void OnNavChecked(object sender, RoutedEventArgs e)
    {
        // 程序回填引发的 Checked：屏幕已在 SyncNavFromSettings 里落定，这里不再走一遍
        if (_syncingNav) return;

        if (sender is not FrameworkElement row) return;
        if (row.Tag is not string section) return;

        ShowSection(section);
    }

    /// <summary>
    /// 点击路径。与 <see cref="OnNavChecked"/> 分开的原因：
    /// 点已经勾选的那一行不会触发 <c>Checked</c>（值没变），但确实触发了 <c>Click</c>。
    /// 内容区与选中态万一不同步（回填中途被打断、脏设置值），点一下就能自己修回来，
    /// 不需要用户再点第二次。
    /// </summary>
    private void OnNavClick(object sender, RoutedEventArgs e)
    {
        if (sender is not FrameworkElement row) return;
        if (row.Tag is not string section) return;

        var target = NormalizeSection(section);
        if (target == _section) return;

        ShowSection(target);
    }

    /// <summary>
    /// 切到某个分区：选中态、内容区、持久化一次落定。可见性只在这里改。
    /// </summary>
    private void ShowSection(string section)
    {
        if (!IsNavReady) return;

        var target = NormalizeSection(section);
        _section = target;

        SelectNavRow(target);
        ApplySectionVisibility(target);

        // 用户点行是明确的意图，不受 _loading 抑制：_loading 挡的是「回填控件时把旧值
        // 当成用户改动再存一遍」，而这里存的就是用户刚选的这一项。
        // 同步落盘还让后续任何一次 SyncFromSettings 读到同一个分区，两个写入方不会再打架。
        Vm?.SetSettingsSection(target);

        // 分区切换后布局变了，模糊面板要重新采样
        Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Loaded, Surface.Refresh);
    }

    /// <summary>
    /// 四个面板按当前分区显隐。只在导航控件都建好后调用：
    /// XAML 解析期间 Checked 会先于后面的面板出现而触发。
    /// </summary>
    private void ApplySectionVisibility(string section)
    {
        PanelTheme.Visibility = section == "theme" ? Visibility.Visible : Visibility.Collapsed;
        PanelLauncher.Visibility = section == "launcher" ? Visibility.Visible : Visibility.Collapsed;
        PanelGames.Visibility = section == "games" ? Visibility.Visible : Visibility.Collapsed;
        PanelAbout.Visibility = section == "about" ? Visibility.Visible : Visibility.Collapsed;
    }

    /// <summary>
    /// 程序回填选中行。设成同一个值时 WPF 不触发 <c>Checked</c>，所以重复调用是安全的；
    /// <see cref="_syncingNav"/> 挡住的是「真的从别的行换过来」那一次。
    /// </summary>
    private void SelectNavRow(string section)
    {
        var target = section switch
        {
            "launcher" => NavLauncher,
            "games" => NavGames,
            "about" => NavAbout,
            _ => NavTheme,
        };

        _syncingNav = true;
        try
        {
            target.IsChecked = true;
        }
        finally
        {
            _syncingNav = false;
        }
    }

    /// <summary>设置文件里的分区名只认这四个；其余值（含空串与手改过的脏值）回到主题。</summary>
    private static string NormalizeSection(string? section) => section switch
    {
        "launcher" => "launcher",
        "games" => "games",
        "about" => "about",
        _ => "theme",
    };

    /// <summary>
    /// 四个导航面板与四个导航行都建好了才允许切分区。
    /// 设置页在 XAML 里一直存在（靠 Visibility 显隐），初次 Loaded 之前也会收到 Checked。
    /// </summary>
    private bool IsNavReady =>
        PanelTheme is not null && PanelLauncher is not null
        && PanelGames is not null && PanelAbout is not null
        && NavTheme is not null && NavLauncher is not null
        && NavGames is not null && NavAbout is not null;

    // ───────────────────────── 明暗 / 材质 / 窗口形态 ─────────────────────────

    private void OnThemeChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loading) return;
        Vm?.SetTheme(ThemeList.SelectedIndex == 1 ? AppTheme.Dark : AppTheme.Light);
    }

    private void OnSurfaceChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loading) return;

        var target = SurfaceList.SelectedIndex == 1 ? WindowSurface.Opaque : WindowSurface.Transparent;
        Vm?.SetSurface(target);

        // WPF 不允许运行时改 AllowsTransparency，两档之间无法原地切换
        if (Window.GetWindow(this) is { } window)
        {
            window.Dispatcher.BeginInvoke(() =>
                MessageBox.Show(
                    Strings.Settings_Surface_RestartBody,
                    Strings.Settings_Surface_RestartTitle,
                    MessageBoxButton.OK,
                    MessageBoxImage.Information));
        }
    }

    private void OnMaterialChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loading) return;

        var kind = MaterialList.SelectedIndex switch
        {
            1 => MaterialKind.Frosted,
            2 => MaterialKind.Solid,
            _ => MaterialKind.Acrylic,
        };

        Vm?.SetMaterial(kind);
        Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Loaded, Surface.Refresh);
    }

    // ───────────────────────── 强调色 ─────────────────────────

    /// <summary>
    /// 建六个预设色点 + 一个自定义入口。
    /// 色板是数据不是样式（每个点的底色与对勾颜色都不一样），所以用代码建而不是写六遍 XAML。
    /// </summary>
    private void BuildAccentRow()
    {
        if (_accentSwatches.Count > 0) return;

        var presets = new (string Id, string Choice, Color Value)[]
        {
            ("violet", AccentDerivation.DefaultChoice, PlusDefault(PaletteColors.Light.Accent)),
            ("blue", "#5b8def", PlusDefault(PaletteColors.Light.Accent)),
            ("teal", "#2f9e8f", PlusDefault(PaletteColors.Light.Accent)),
            ("amber", "#c98a2e", PlusDefault(PaletteColors.Light.Accent)),
            ("coral", "#d9605a", PlusDefault(PaletteColors.Light.Accent)),
            ("moss", "#6f8f45", PlusDefault(PaletteColors.Light.Accent)),
        };

        foreach (var (id, choice, fallback) in presets)
        {
            var swatchColor = choice == AccentDerivation.DefaultChoice
                ? fallback
                : ParseColor(choice);

            var dot = new Border
            {
                Width = 30,
                Height = 30,
                CornerRadius = new CornerRadius(15),
                Background = new SolidColorBrush(swatchColor),
                BorderBrush = (Brush)Application.Current.Resources["Brush.LineStrong"],
                BorderThickness = new Thickness(1),
                Margin = new Thickness(0, 0, 10, 0),
                Cursor = System.Windows.Input.Cursors.Hand,
                Tag = choice,
                ToolTip = PresetName(id),
            };

            dot.MouseLeftButtonUp += (_, e) =>
            {
                e.Handled = true;
                Vm?.SetAccent(choice);
                RefreshAccentSelection();
            };

            _accentSwatches.Add(dot);
            _ = AccentRow.Children.Add(dot);
        }

        // 自定义：点开系统取色器不现实（WPF 没有内置颜色对话框），改用输入框
        var custom = new Button
        {
            Style = (Style)Application.Current.Resources["Button.Small"],
            Content = Strings.Settings_Accent_Custom,
            Margin = new Thickness(4, 0, 0, 0),
            VerticalAlignment = VerticalAlignment.Center,
            ToolTip = Strings.Settings_Accent_CustomHint,
        };

        custom.Click += (_, _) => PromptCustomAccent();
        _ = AccentRow.Children.Add(custom);
    }

    private static Color PlusDefault(Color fallback) => fallback;

    private static Color ParseColor(string hex)
    {
        try
        {
            return (Color)ColorConverter.ConvertFromString(hex);
        }
        catch (FormatException)
        {
            return PaletteColors.Light.Accent;
        }
    }

    private static string PresetName(string id) => id switch
    {
        "violet" => Strings.Settings_Accent_Presets_Violet,
        "blue" => Strings.Settings_Accent_Presets_Blue,
        "teal" => Strings.Settings_Accent_Presets_Teal,
        "amber" => Strings.Settings_Accent_Presets_Amber,
        "coral" => Strings.Settings_Accent_Presets_Coral,
        "moss" => Strings.Settings_Accent_Presets_Moss,
        _ => id,
    };

    /// <summary>选中态用一圈强调色外环表示，不改变圆点自身的颜色。</summary>
    private void RefreshAccentSelection()
    {
        var current = Vm?.Settings.Accent ?? AccentDerivation.DefaultChoice;

        foreach (var dot in _accentSwatches)
        {
            var choice = dot.Tag as string;
            var active = string.Equals(choice, current, StringComparison.OrdinalIgnoreCase);
            dot.BorderBrush = active
                ? (Brush)Application.Current.Resources["Brush.Accent"]
                : (Brush)Application.Current.Resources["Brush.LineStrong"];
            dot.BorderThickness = new Thickness(active ? 2 : 1);

            // 默认档没有固定色值：它的实际颜色由当前明暗的主题令牌决定，
            // 每次刷新时回填，否则深色模式下这个点会显示成亮色的紫罗兰
            if (choice == AccentDerivation.DefaultChoice)
            {
                dot.Background = (Brush)Application.Current.Resources["Brush.AccentSolid"];
            }
        }

        ResetAccentButton.IsEnabled = current != AccentDerivation.DefaultChoice;
    }

    /// <summary>
    /// 自定义强调色。WPF 没有内置取色对话框，这里用一个最小的输入窗：
    /// 只收 #rrggbb，输入非法时保持原值并给出提示。
    /// </summary>
    private void PromptCustomAccent()
    {
        var dialog = new Window
        {
            Title = Strings.Settings_Accent_Custom,
            Width = 320,
            SizeToContent = SizeToContent.Height,
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            Owner = Window.GetWindow(this),
            ResizeMode = ResizeMode.NoResize,
            WindowStyle = WindowStyle.ToolWindow,
            Background = (Brush)Application.Current.Resources["Brush.Canvas"],
        };

        var input = new TextBox
        {
            Text = Vm?.Settings.Accent == AccentDerivation.DefaultChoice
                ? "#8e8cd8"
                : Vm?.Settings.Accent ?? "#8e8cd8",
            Margin = new Thickness(0, 0, 0, 12),
        };

        var stack = new StackPanel { Margin = new Thickness(16) };
        stack.Children.Add(new TextBlock
        {
            Text = Strings.Settings_Accent_CustomPrompt,
            Margin = new Thickness(0, 0, 0, 8),
            Foreground = (Brush)Application.Current.Resources["Brush.Ink2"],
        });
        stack.Children.Add(input);

        var buttons = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            HorizontalAlignment = HorizontalAlignment.Right,
        };

        var cancel = new Button
        {
            Style = (Style)Application.Current.Resources["ButtonBase"],
            Content = Strings.Common_Cancel,
            Margin = new Thickness(0, 0, 8, 0),
            IsCancel = true,
        };

        var ok = new Button
        {
            Style = (Style)Application.Current.Resources["Button.Primary"],
            Content = Strings.Common_Confirm,
            IsDefault = true,
        };

        ok.Click += (_, _) =>
        {
            var normalized = AccentDerivation.NormalizeChoice(input.Text);
            Vm?.SetAccent(normalized);
            dialog.Close();
            RefreshAccentSelection();
        };

        buttons.Children.Add(cancel);
        buttons.Children.Add(ok);
        stack.Children.Add(buttons);

        dialog.Content = stack;
        _ = dialog.ShowDialog();
    }

    private void OnResetAccent(object sender, RoutedEventArgs e)
    {
        Vm?.SetAccent(AccentDerivation.DefaultChoice);
        RefreshAccentSelection();
    }

    // ───────────────────────── 背景 ─────────────────────────

    private void OnBackgroundKindChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loading) return;

        var vm = Vm;
        if (vm is null) return;

        var kind = BackgroundList.SelectedIndex switch
        {
            0 => BackgroundKind.None,
            2 => BackgroundKind.Image,
            _ => BackgroundKind.Grid,
        };

        // 选「图片」但还没有图：直接拉出选图对话框，省掉「先选档位再点选图」两步
        if (kind == BackgroundKind.Image && string.IsNullOrWhiteSpace(vm.Settings.WallpaperPath))
        {
            var path = vm.PickWallpaper();
            if (path is null)
            {
                // 用户取消：退回网格档，不要留在空的图片档
                _loading = true;
                BackgroundList.SelectedIndex = 1;
                _loading = false;
                UpdateBackgroundPanels();
                return;
            }

            vm.SetWallpaper(path);
        }
        else
        {
            vm.SetBackgroundKind(kind);
        }

        UpdateBackgroundPanels();
        RefreshWallpaperPreview();
    }

    /// <summary>按背景档位切换可见的面板：透明档露浓度，图片档露预览与遮罩/模糊。</summary>
    private void UpdateBackgroundPanels()
    {
        if (OpacityPanel is null || ImagePanel is null) return;

        var index = BackgroundList?.SelectedIndex ?? 1;
        OpacityPanel.Visibility = index == 0 ? Visibility.Visible : Visibility.Collapsed;
        ImagePanel.Visibility = index == 2 ? Visibility.Visible : Visibility.Collapsed;
    }

    private void RefreshWallpaperPreview()
    {
        var path = Vm?.Settings.WallpaperPath;
        var image = AvatarService.TryLoadImage(path);

        WallpaperPreview.Source = image;
        WallpaperEmpty.Visibility = image is null ? Visibility.Visible : Visibility.Collapsed;
        RemoveWallpaperButton.IsEnabled = image is not null;
    }

    private void OnPickWallpaper(object sender, RoutedEventArgs e)
    {
        var vm = Vm;
        if (vm is null) return;

        var path = vm.PickWallpaper();
        if (path is null) return;

        vm.SetWallpaper(path);
        RefreshWallpaperPreview();
        UpdateBackgroundPanels();
    }

    private void OnRemoveWallpaper(object sender, RoutedEventArgs e)
    {
        Vm?.SetWallpaper(null);
        RefreshWallpaperPreview();

        _loading = true;
        BackgroundList.SelectedIndex = 1;
        _loading = false;
        UpdateBackgroundPanels();
    }

    private void OnOpacityChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        UpdateTuningLabels();
        if (_loading) return;

        Vm?.SetBackgroundTuning(opacity: (int)Math.Round(e.NewValue));
    }

    private void OnDimChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        UpdateTuningLabels();
        if (_loading) return;

        Vm?.SetBackgroundTuning(dim: (int)Math.Round(e.NewValue));
    }

    private void OnBlurChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        UpdateTuningLabels();
        if (_loading) return;

        Vm?.SetBackgroundTuning(blur: (int)Math.Round(e.NewValue));
    }

    private void UpdateTuningLabels()
    {
        if (OpacityValue is null || DimValue is null || BlurValue is null) return;

        OpacityValue.Text = $"{(int)Math.Round(OpacitySlider.Value)}%";
        DimValue.Text = $"{(int)Math.Round(DimSlider.Value)}%";
        BlurValue.Text = $"{(int)Math.Round(BlurSlider.Value)}px";
    }

    private void OnToggleHomeArt(object sender, RoutedEventArgs e)
    {
        if (_loading) return;
        Vm?.SetHomeArt(HomeArtSwitch.IsChecked == true);
    }

    // ───────────────────────── 首页文字 ─────────────────────────

    private void OnHomeCopyChanged(object sender, TextChangedEventArgs e)
    {
        if (_loading) return;
        Vm?.SetHomeCopy(HomeTitleBox.Text, HomeTaglineBox.Text);
    }

    private void OnResetHomeCopy(object sender, RoutedEventArgs e)
    {
        // 先清空输入框再保存：留空表示「用语言包默认值」，这正是恢复默认的含义
        _loading = true;
        HomeTitleBox.Text = string.Empty;
        HomeTaglineBox.Text = string.Empty;
        _loading = false;

        Vm?.SetHomeCopy(null, null);
    }

    // ───────────────────────── 启动器 ─────────────────────────

    private void OnToggleScanOnStart(object sender, RoutedEventArgs e)
    {
        if (_loading) return;
        Vm?.SetScanOnStart(ScanOnStartSwitch.IsChecked == true);
    }

    private void OnLanguageChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loading) return;

        var locale = LanguageList.SelectedIndex == 0 ? "zh-CN" : "en-US";
        Vm?.SetLocale(locale);

        // 语言切换会换掉全部文案，本页要重新回填（Text 属性里存的是上一次的字符串）
        SyncFromSettings();
    }
}
