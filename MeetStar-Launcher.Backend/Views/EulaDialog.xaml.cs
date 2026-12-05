using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Media;

namespace MeetStar_Launcher.Backend.Views;

/// <summary>
/// EULA 查看对话框。Show 塞入标题/版本/正文，正文按 Markdown 子集渲染成富文本。
/// 关闭只动自己：它叠在账户抽屉之上，抽屉的开合状态不受影响。
/// </summary>
public partial class EulaDialog : UserControl
{
    public EulaDialog()
    {
        InitializeComponent();
    }

    public bool IsOpen => Root.Visibility == Visibility.Visible;

    /// <summary>面板模糊的采样由窗口统一刷新。</summary>
    public void RefreshBlur() => Dialog.Refresh();

    /// <summary>打开对话框并渲染正文。body 为 Markdown 子集（标题/列表/链接/粗体）。</summary>
    public void Show(string title, string? version, string? body, string? fallbackText)
    {
        TitleText.Text = title;
        VersionText.Text = version is { Length: > 0 } ? $"v{version}" : string.Empty;
        VersionText.Visibility = version is { Length: > 0 } ? Visibility.Visible : Visibility.Collapsed;

        ContentHost.Children.Clear();
        if (string.IsNullOrWhiteSpace(body))
        {
            ContentHost.Children.Add(new TextBlock
            {
                Style = (Style)FindResource("Text.Small"),
                Text = fallbackText ?? string.Empty,
                TextWrapping = TextWrapping.Wrap,
                Foreground = (Brush)FindResource("Brush.Ink2"),
            });
        }
        else
        {
            foreach (var block in EulaMarkdown.BuildBlocks(body))
            {
                ContentHost.Children.Add(block);
            }
        }

        Root.Visibility = Visibility.Visible;
    }

    public void Close() => Root.Visibility = Visibility.Collapsed;

    private void OnScrimDown(object sender, MouseButtonEventArgs e)
    {
        e.Handled = true;
        Close();
    }

    private void OnClose(object sender, RoutedEventArgs e) => Close();

    /// <summary>Esc 关闭；焦点落在卡片内时才截获，避免抢窗口级快捷键。</summary>
    protected override void OnPreviewKeyDown(KeyEventArgs e)
    {
        base.OnPreviewKeyDown(e);

        if (!IsOpen) return;

        if (e.Key == Key.Escape)
        {
            Close();
            e.Handled = true;
        }
    }
}

/// <summary>
/// EULA 正文的 Markdown 子集渲染。规则照搬旧前端 EulaDocument.vue：
/// <list type="bullet">
///   <item>#/##/### 三档标题；</item>
///   <item>- 或 * 开头的无序列表，连续行合并成一组；</item>
///   <item>「数字.」开头的有序列表，跨空行不断开（编号连续）；</item>
///   <item>[label](url) 渲染成链接（只取 label，点击用系统浏览器打开 url）；</item>
///   <item>**bold** 渲染成粗体，只取文本。</item>
/// </list>
/// 其余行按普通段落处理；行内 ** 解析采用与旧版一致的最短匹配。
/// </summary>
public static class EulaMarkdown
{
    public static List<FrameworkElement> BuildBlocks(string markdown)
    {
        var blocks = new List<FrameworkElement>();
        var lines = markdown.Replace("\r\n", "\n").Split('\n');

        var paragraph = new List<string>();
        var unordered = new List<string>();
        var ordered = new List<string>();

        void FlushParagraph()
        {
            if (paragraph.Count == 0) return;
            var text = string.Join('\n', paragraph);
            blocks.Add(MakeParagraph(text, isHeading: false, level: 0));
            paragraph.Clear();
        }

        void FlushUnordered()
        {
            if (unordered.Count == 0) return;
            var listText = new TextBlock
            {
                Style = (Style)Application.Current.Resources["Text.Small"],
                Foreground = (Brush)Application.Current.Resources["Brush.Ink2"],
                TextWrapping = TextWrapping.Wrap,
                Margin = new Thickness(0, 2, 0, 2),
            };
            foreach (var item in unordered)
            {
                listText.Inlines.Add(new Run("•  "));
                AppendInline(listText.Inlines, item);
            }

            blocks.Add(listText);
            unordered.Clear();
        }

        void FlushOrdered()
        {
            if (ordered.Count == 0) return;
            var listText = new TextBlock
            {
                Style = (Style)Application.Current.Resources["Text.Small"],
                Foreground = (Brush)Application.Current.Resources["Brush.Ink2"],
                TextWrapping = TextWrapping.Wrap,
                Margin = new Thickness(0, 2, 0, 2),
            };
            for (var i = 0; i < ordered.Count; i++)
            {
                listText.Inlines.Add(new Run($"{i + 1}.  "));
                AppendInline(listText.Inlines, ordered[i]);
            }

            blocks.Add(listText);
            ordered.Clear();
        }

        for (var i = 0; i < lines.Length; i++)
        {
            var line = lines[i];
            var trimmed = line.TrimStart();

            if (trimmed.Length == 0)
            {
                FlushParagraph();
                FlushUnordered();
                FlushOrdered();
                continue;
            }

            if (trimmed.StartsWith('#'))
            {
                var level = trimmed.TakeWhile(c => c == '#').Count();
                var text = trimmed[level..].TrimStart();
                FlushParagraph();
                FlushUnordered();
                FlushOrdered();
                blocks.Add(MakeParagraph(text, isHeading: true, level: Math.Min(level, 3)));
                continue;
            }

            if ((trimmed.StartsWith("- ") || trimmed.StartsWith("* ")) && trimmed.Length > 2)
            {
                FlushParagraph();
                FlushOrdered();
                unordered.Add(trimmed[2..].Trim());
                continue;
            }

            if (IsOrderedItem(trimmed))
            {
                FlushParagraph();
                FlushUnordered();
                var dot = trimmed.IndexOf('.');
                ordered.Add(trimmed[(dot + 1)..].TrimStart());
                continue;
            }

            FlushUnordered();
            FlushOrdered();
            paragraph.Add(line.TrimEnd());
        }

        FlushParagraph();
        FlushUnordered();
        FlushOrdered();
        return blocks;
    }

    private static bool IsOrderedItem(string line)
    {
        var digits = line.TakeWhile(char.IsDigit).Count();
        if (digits == 0) return false;
        return digits < line.Length && line[digits] == '.' && digits + 1 < line.Length && line[digits + 1] == ' ';
    }

    private static TextBlock MakeParagraph(string text, bool isHeading, int level)
    {
        var block = new TextBlock
        {
            TextWrapping = TextWrapping.Wrap,
            Margin = new Thickness(0, level switch { 1 => 10, 2 => 8, 3 => 6, _ => 3 }, 0, 3),
        };

        if (isHeading)
        {
            block.FontSize = level switch { 1 => 19, 2 => 16, _ => 14.5 };
            block.FontWeight = FontWeights.SemiBold;
            block.Foreground = (Brush)Application.Current.Resources["Brush.Ink"];
            block.Text = text;
            return block;
        }

        block.Style = (Style)Application.Current.Resources["Text.Small"];
        block.Foreground = (Brush)Application.Current.Resources["Brush.Ink2"];
        AppendInline(block.Inlines, text);
        return block;
    }

    /// <summary>
    /// 行内解析：[label](url) 出链接、**bold** 出粗体。
    /// 用最左最短匹配，与旧实现一致：嵌套或未闭合的标记按原文渲染。
    /// </summary>
    private static void AppendInline(InlineCollection inlines, string text)
    {
        var start = 0;
        while (start < text.Length)
        {
            var link = text.IndexOf('[', start);
            var bold = text.IndexOf("**", start, StringComparison.Ordinal);

            if (link < 0 && bold < 0)
            {
                inlines.Add(new Run(text[start..]));
                return;
            }

            if (bold >= 0 && (link < 0 || bold < link))
            {
                var end = text.IndexOf("**", bold + 2, StringComparison.Ordinal);
                if (end < 0)
                {
                    inlines.Add(new Run(text[start..]));
                    return;
                }

                if (bold > start) inlines.Add(new Run(text[start..bold]));
                inlines.Add(new Run(text[(bold + 2)..end]) { FontWeight = FontWeights.SemiBold });
                start = end + 2;
                continue;
            }

            // 链接分支
            var labelEnd = text.IndexOf(']', link + 1);
            if (labelEnd < 0 || labelEnd + 1 >= text.Length || text[labelEnd + 1] != '(')
            {
                inlines.Add(new Run(text[start..(link + 1)]));
                start = link + 1;
                continue;
            }

            var urlEnd = text.IndexOf(')', labelEnd + 2);
            if (urlEnd < 0)
            {
                inlines.Add(new Run(text[start..(link + 1)]));
                start = link + 1;
                continue;
            }

            if (link > start) inlines.Add(new Run(text[start..link]));

            var label = text[(link + 1)..labelEnd];
            var url = text[(labelEnd + 2)..urlEnd];
            var hyperlink = new Hyperlink(new Run(label))
            {
                Foreground = (Brush)Application.Current.Resources["Brush.AccentText"],
                TextDecorations = null,
                Cursor = Cursors.Hand,
            };
            hyperlink.Click += (_, _) => OpenUrl(url);
            inlines.Add(hyperlink);

            start = urlEnd + 1;
        }
    }

    private static void OpenUrl(string url)
    {
        if (string.IsNullOrWhiteSpace(url)) return;

        try
        {
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(url) { UseShellExecute = true });
        }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            Diagnostics.Warn($"打开链接失败: {url}: {ex.Message}");
        }
    }
}
