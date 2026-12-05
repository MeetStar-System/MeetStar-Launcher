using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using MeetStar_Launcher.Backend.Services;
using MeetStar_Launcher.Backend.Resources;
using MeetStar_Launcher.Backend.ViewModels;

namespace MeetStar_Launcher.Backend.Views;

/// <summary>
/// 首页左下角的游戏夹：一叠牌，悬停摊成扇形，点左后侧的空白卡摊成横排。
///
/// 卡片全部在代码里建：位置、倾角、层叠与抽出位移都按索引算，
/// 用 XAML 模板表达等于把同一套公式抄两遍。命中判定也由这里做：
/// 指针横坐标离哪张牌的横向中心最近就抽哪张——牌会跟着指针上移，
/// 交给 WPF 的悬停命中会在「牌在」与「牌走」之间来回切换，两张牌跟着抽搐。
/// </summary>
public partial class GameFolder : UserControl
{
    private const int MaxCards = 8;
    private const double CardWidth = 116;
    private const double CardHeight = 174;

    /// <summary>牌堆容器高 212：牌高 174 + 抽出空间 38。</summary>
    private const double PileHeight = 212;

    /// <summary>横排相邻牌压掉 12px：压太多只剩一条竖缝，认不出是哪款游戏。</summary>
    private const double TrayOverlap = 12;

    /// <summary>移开鼠标后延时收起：牌堆靠左，指针只是路过就立刻合上会让人抓不住。</summary>
    private static readonly TimeSpan CloseDelay = TimeSpan.FromMilliseconds(200);

    private readonly List<Border> _pileCards = [];
    private readonly List<Border> _trayCards = [];
    private readonly Dictionary<Border, Border> _labelBars = [];

    private Border? _blankCard;
    private FolderStage _stage = FolderStage.Closed;
    private int _hovered = -1;
    private bool _blankHovered;
    private System.Windows.Threading.DispatcherTimer? _closeTimer;

    public GameFolder()
    {
        InitializeComponent();

        HitArea.MouseEnter += (_, _) => OpenPile();
        HitArea.MouseLeave += (_, _) => OnPileLeave();
        HitArea.MouseMove += (_, e) => OnPileMove(e);
        HitArea.MouseLeftButtonUp += (_, e) => OnPileClick(e);

        Loaded += (_, _) => Rebuild();
        DataContextChanged += (_, _) => Rebuild();
    }

    private MainViewModel? Vm => DataContext as MainViewModel;

    private static T Resource<T>(string key) => (T)Application.Current.Resources[key];

    private void Rebuild()
    {
        _pileCards.Clear();
        _trayCards.Clear();
        _labelBars.Clear();
        _blankCard = null;
        PileCanvas.Children.Clear();
        TrayCanvas.Children.Clear();

        var vm = Vm;
        if (vm is null) return;

        var games = vm.FolderCards.Take(MaxCards).ToList();
        for (var index = 0; index < games.Count; index++)
        {
            // 牌堆与横排各建一份：两处的交互与初始可见性不同，共享控件反而要来回搬
            var pile = BuildCard(games[index], interactive: false);
            _pileCards.Add(pile);
            PileCanvas.Children.Add(pile);

            var tray = BuildCard(games[index], interactive: true);
            tray.Visibility = Visibility.Collapsed;
            _trayCards.Add(tray);
            TrayCanvas.Children.Add(tray);
        }

        if (vm.HasFolderRest)
        {
            var more = BuildMoreCard(vm.FolderRest);
            more.Visibility = Visibility.Collapsed;
            _trayCards.Add(more);
            TrayCanvas.Children.Add(more);
        }

        LayoutClosed();
    }

    /// <summary>一张封面卡：圆角、描边、封面图或首字母兜底、悬停时出现的名字条。</summary>
    private Border BuildCard(GameItem game, bool interactive)
    {
        var face = new Grid();

        if (game.Cover is not null)
        {
            face.Children.Add(new Image
            {
                Source = game.Cover,
                Stretch = Stretch.UniformToFill,
                IsHitTestVisible = false,
            });
        }
        else
        {
            face.Children.Add(new TextBlock
            {
                Text = game.Initial,
                FontFamily = Resource<FontFamily>("Font.DisplayFamily"),
                FontSize = 30,
                FontWeight = FontWeights.SemiBold,
                Foreground = Resource<Brush>("Brush.Ink3"),
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
            });
        }

        // 名字条默认不可见：压在下面的牌只露几像素，常显一定被截断
        var labelBar = new Border
        {
            VerticalAlignment = VerticalAlignment.Bottom,
            Background = Resource<Brush>("Brush.PopFill"),
            Padding = new Thickness(0, 14, 0, 0),
            Opacity = 0,
            IsHitTestVisible = false,
            Child = new TextBlock
            {
                Text = game.Name,
                FontSize = Resource<double>("Font.Meta"),
                Foreground = Resource<Brush>("Brush.Ink"),
                TextTrimming = TextTrimming.CharacterEllipsis,
                Margin = new Thickness(9, 0, 9, 7),
            },
        };

        face.Children.Add(labelBar);

        var card = new Border
        {
            Width = CardWidth,
            Height = CardHeight,
            CornerRadius = Resource<CornerRadius>("Radius.Card"),
            BorderThickness = new Thickness(1),
            BorderBrush = Resource<Brush>("Brush.Line"),
            Background = Resource<Brush>("Brush.FaceSunken"),
            ClipToBounds = true,
            RenderTransformOrigin = new Point(0.5, 1),
            Child = face,
            Tag = game,
            ToolTip = game.Name,
        };

        if (interactive)
        {
            card.Cursor = Cursors.Hand;
            card.MouseLeftButtonUp += (_, e) =>
            {
                e.Handled = true;
                Pick(game);
            };
        }

        _labelBars[card] = labelBar;
        return card;
    }

    /// <summary>「+N 更多」卡：虚线的面 + 数量，点了切到游戏库。</summary>
    private Border BuildMoreCard(int rest)
    {
        var face = new StackPanel
        {
            VerticalAlignment = VerticalAlignment.Center,
            HorizontalAlignment = HorizontalAlignment.Center,
        };

        face.Children.Add(new TextBlock
        {
            Text = $"+{rest}",
            FontFamily = Resource<FontFamily>("Font.DisplayFamily"),
            FontSize = 22,
            FontWeight = FontWeights.SemiBold,
            HorizontalAlignment = HorizontalAlignment.Center,
            Foreground = Resource<Brush>("Brush.Ink2"),
        });

        face.Children.Add(new TextBlock
        {
            Text = Strings.Home_Folder_More,
            FontSize = Resource<double>("Font.Micro"),
            HorizontalAlignment = HorizontalAlignment.Center,
            Margin = new Thickness(0, 2, 0, 0),
            Foreground = Resource<Brush>("Brush.Ink3"),
        });

        var card = new Border
        {
            Width = CardWidth,
            Height = CardHeight,
            CornerRadius = Resource<CornerRadius>("Radius.Card"),
            BorderThickness = new Thickness(1),
            BorderBrush = Resource<Brush>("Brush.LineStrong"),
            Background = Resource<Brush>("Brush.Face"),
            Child = face,
            Cursor = Cursors.Hand,
            ToolTip = Strings.Home_Folder_More,
        };

        card.MouseLeftButtonUp += (_, e) =>
        {
            e.Handled = true;
            Close();
            Vm?.ShowLibraryCommand.Execute(null);
        };

        return card;
    }

    // ───────────────────────── 展开 / 收起 ─────────────────────────

    private void OpenPile()
    {
        CancelClose();
        if (_stage != FolderStage.Closed) return;

        _stage = FolderStage.Pile;
        LayoutPile();
    }

    private void OnPileLeave()
    {
        CancelClose();

        // 横排是点出来的，指针一挪就收走等于白点一下；横排靠点空白、Esc 或选中一张收
        if (_stage == FolderStage.Row) return;

        _closeTimer = new System.Windows.Threading.DispatcherTimer { Interval = CloseDelay };
        _closeTimer.Tick += (_, _) =>
        {
            CancelClose();
            Close();
        };
        _closeTimer.Start();
    }

    private void CancelClose()
    {
        if (_closeTimer is null) return;

        _closeTimer.Stop();
        _closeTimer = null;
    }

    private void Close()
    {
        CancelClose();
        _hovered = -1;
        _blankHovered = false;
        _stage = FolderStage.Closed;
        LayoutClosed();
    }

    private void Spread()
    {
        CancelClose();
        _hovered = -1;
        _blankHovered = false;
        _stage = FolderStage.Row;
        LayoutRow();
    }

    // ───────────────────────── 指针命中 ─────────────────────────

    /// <summary>
    /// 抽哪一张由指针的横坐标算，不靠悬停事件：牌抽出后自己会上移，
    /// 一旦交给 WPF 做命中，指针位置就在「牌在」与「牌走」之间来回切换，两张牌跟着抽搐。
    /// 这里按指针离哪张牌的横向中心最近来选，牌怎么动都不影响判定。
    /// </summary>
    private void OnPileMove(MouseEventArgs e)
    {
        if (_stage != FolderStage.Pile || _pileCards.Count == 0) return;

        var x = e.GetPosition(PileCanvas).X;

        // 牌堆左后侧那 26px 是空白卡的命中区：指针压上去就选中它，
        // 按最近中心算会顶出最左边那张牌，看着像误触
        var blankCenter = (PileCanvas.Width - CardWidth) / 2 - 22;
        var overBlank = x < blankCenter + 8;

        var index = overBlank ? -1 : IndexAt(x);
        if (overBlank == _blankHovered && index == _hovered) return;

        _blankHovered = overBlank;
        _hovered = index;
        ApplyHover();
    }

    private int IndexAt(double x)
    {
        var best = -1;
        var bestDistance = double.PositiveInfinity;

        for (var i = 0; i < _pileCards.Count; i++)
        {
            var distance = Math.Abs(x - CardCenterX(i));
            if (distance >= bestDistance) continue;

            bestDistance = distance;
            best = i;
        }

        return best;
    }

    /// <summary>扇形展开后第 i 张牌的中心横坐标。</summary>
    private static double CardCenterX(int index) =>
        (160 - CardWidth) / 2 + CardWidth / 2 + (index - 3.5) * 4;

    private void OnPileClick(MouseButtonEventArgs e)
    {
        if (_stage == FolderStage.Closed) return;

        if (_blankHovered)
        {
            Spread();
            e.Handled = true;
            return;
        }

        var index = IndexAt(e.GetPosition(PileCanvas).X);
        if (index < 0 || index >= _pileCards.Count) return;
        if (_pileCards[index].Tag is not GameItem game) return;

        Pick(game);
        e.Handled = true;
    }

    private void Pick(GameItem game)
    {
        Close();
        Vm?.Select(game);
    }

    // ───────────────────────── 布局 ─────────────────────────

    private void LayoutClosed()
    {
        TrayCanvas.Visibility = Visibility.Collapsed;
        TrayCanvas.Height = 0;
        if (_blankCard is not null) _blankCard.Visibility = Visibility.Collapsed;

        // 合着：一叠牌，每张错开 1.2px，看上去是叠着的而不是散开的
        for (var i = 0; i < _pileCards.Count; i++)
        {
            var card = _pileCards[i];
            card.Visibility = Visibility.Visible;
            Canvas.SetLeft(card, (PileCanvas.Width - CardWidth) / 2 + (i - 3.5) * 1.2);
            Canvas.SetTop(card, PileHeight - CardHeight);
            card.RenderTransform = Transform.Identity;
            Panel.SetZIndex(card, i);
            SetLabelVisible(card, false);
        }

        foreach (var card in _trayCards)
        {
            card.Visibility = Visibility.Collapsed;
        }
    }

    /// <summary>扇形：每张错开 4px 并转 1.7°，指针指着的那张抽出 38px。</summary>
    private void LayoutPile()
    {
        TrayCanvas.Visibility = Visibility.Collapsed;

        for (var i = 0; i < _pileCards.Count; i++)
        {
            _pileCards[i].Visibility = Visibility.Visible;
        }

        if (_blankCard is null)
        {
            _blankCard = BuildBlankCard();
            PileCanvas.Children.Add(_blankCard);
        }

        _blankCard.Visibility = Visibility.Visible;
        ApplyHover();
    }

    private void ApplyHover()
    {
        for (var i = 0; i < _pileCards.Count; i++)
        {
            var card = _pileCards[i];
            var local = i - 3.5;

            // 扇形偏移与倾角挂在 TransformGroup 上，抽出用独立的 TranslateTransform：
            // 两者叠在一起，抽出后牌仍保持原来的倾角
            var transform = new TransformGroup();
            transform.Children.Add(new RotateTransform(local * 1.7, CardWidth / 2, CardHeight));
            transform.Children.Add(new TranslateTransform(0, i == _hovered ? -38 : 0));
            card.RenderTransform = transform;

            Panel.SetZIndex(card, i == _hovered ? 100 : i);
            SetLabelVisible(card, i == _hovered);
        }

        if (_blankCard is null) return;

        // 空白卡只在扇形形态露出：合着时藏进牌堆里
        var transformGroup = new TransformGroup();
        transformGroup.Children.Add(new RotateTransform(_blankHovered ? -11 : -9));
        transformGroup.Children.Add(new TranslateTransform(_blankHovered ? -26 : -22, _blankHovered ? -12 : 0));
        _blankCard.RenderTransform = transformGroup;
        _blankCard.Opacity = 1;
    }

    /// <summary>牌堆左后侧的空白卡：点它把这摞摊成横排。</summary>
    private Border BuildBlankCard()
    {
        var card = new Border
        {
            Width = CardWidth,
            Height = CardHeight,
            CornerRadius = Resource<CornerRadius>("Radius.Card"),
            BorderThickness = new Thickness(1),
            BorderBrush = Resource<Brush>("Brush.Line"),
            Background = Resource<Brush>("Brush.FaceSunken"),
            RenderTransformOrigin = new Point(0.5, 1),
            Cursor = Cursors.Hand,
            ToolTip = Strings.Home_Folder_Fan,
        };

        // 命中区只留左外侧一条：整张卡都接事件的话它会把牌堆的点击全吃掉
        card.Clip = new RectangleGeometry(new Rect(0, 0, 26, CardHeight));

        Canvas.SetLeft(card, (PileCanvas.Width - CardWidth) / 2);
        Canvas.SetTop(card, PileHeight - CardHeight);
        Panel.SetZIndex(card, 0);
        return card;
    }

    /// <summary>横排：逐张向右发牌，相邻压 12px。</summary>
    private void LayoutRow()
    {
        TrayCanvas.Visibility = Visibility.Visible;
        TrayCanvas.Height = CardHeight + 12;
        if (_blankCard is not null) _blankCard.Visibility = Visibility.Collapsed;

        foreach (var card in _pileCards)
        {
            card.Visibility = Visibility.Collapsed;
        }

        for (var i = 0; i < _trayCards.Count; i++)
        {
            var card = _trayCards[i];
            card.Visibility = Visibility.Visible;
            Canvas.SetLeft(card, i * (CardWidth - TrayOverlap));
            Canvas.SetTop(card, 0);
            card.RenderTransform = Transform.Identity;
            Panel.SetZIndex(card, i);
        }
    }

    private void SetLabelVisible(Border card, bool visible)
    {
        if (!_labelBars.TryGetValue(card, out var bar)) return;

        var animation = new DoubleAnimation(visible ? 1 : 0, TimeSpan.FromMilliseconds(110))
        {
            EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut },
        };
        bar.BeginAnimation(OpacityProperty, animation);
    }

    private enum FolderStage
    {
        Closed,
        Pile,
        Row,
    }
}
