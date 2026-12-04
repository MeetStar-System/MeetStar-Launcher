using System.Globalization;
using System.Windows;
using System.Windows.Data;

namespace MeetStar_Launcher.Backend.Views;

/// <summary>
/// 界面绑定用的转换器。集中在一个文件：散落到各视图的转换逻辑
/// 会让「为什么这里显示 0」「为什么那里没隐藏」变成逐文件翻找。
/// 实例在 App.xaml 里声明，XAML 用 StaticResource 取。
/// </summary>
public sealed class InverseBoolToVisibilityConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture) =>
        value is true ? Visibility.Collapsed : Visibility.Visible;

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        value is Visibility.Collapsed;
}

/// <summary>0..100 → "42%"。</summary>
public sealed class PercentConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture) =>
        value is IConvertible convertible
            ? $"{System.Convert.ToInt32(convertible, CultureInfo.InvariantCulture)}%"
            : "0%";

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

/// <summary>像素值 → "12px"。</summary>
public sealed class PixelConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture) =>
        value is IConvertible convertible
            ? $"{System.Convert.ToInt32(convertible, CultureInfo.InvariantCulture)}px"
            : "0px";

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

/// <summary>窗口高度 → 底部暗角高度（36%）。暗角要贴住窗口下缘，不能按内容盒算。</summary>
public sealed class FractionConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture)
    {
        var fraction = parameter is string text
                       && double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed)
            ? parsed
            : 0.36;

        return value is double height && !double.IsNaN(height) ? height * fraction : 0d;
    }

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

/// <summary>枚举值是否等于参数（区分子视图、分段控件的选中态）。</summary>
public sealed class EqualsConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture) =>
        value is not null && parameter is not null && value.ToString() == parameter.ToString();

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        value is true ? parameter : Binding.DoNothing;
}

/// <summary>把字符串首字母之外的场景用不上这个转换：这里处理「空串 → 折叠」。</summary>
public sealed class EmptyToCollapsedConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture) =>
        value is string text && text.Length > 0 ? Visibility.Visible : Visibility.Collapsed;

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

/// <summary>数值 → 是否大于 0（用于「还有更多游戏」这类数量判断）。</summary>
public sealed class PositiveToVisibilityConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture) =>
        value is IConvertible convertible && System.Convert.ToInt32(convertible, CultureInfo.InvariantCulture) > 0
            ? Visibility.Visible
            : Visibility.Collapsed;

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

/// <summary>空串 → 可见。用于「未登录时露出用户图标」这类与 EmptyToCollapsed 互斥的场景。</summary>
public sealed class InverseEmptyToCollapsedConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture) =>
        value is string text && text.Length > 0 ? Visibility.Collapsed : Visibility.Visible;

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

/// <summary>
/// 值是否为 null → 可见性，取反：有值才可见。
/// 用于「有封面才显示图片」「选中游戏才显示启动键」这类判断。
/// </summary>
public sealed class NotNullToVisibilityConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture) =>
        value is null ? Visibility.Collapsed : Visibility.Visible;

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

/// <summary>值是否为 null → 可见性：为空才可见。用于「没有封面时显示首字母」。</summary>
public sealed class InverseNotNullToVisibilityConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture) =>
        value is null ? Visibility.Visible : Visibility.Collapsed;

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

/// <summary>
/// bool（窗口是否在前台）→ 透明度。不活跃时退到参数给定的值（缺省 0.82）。
/// 失焦只退半档，不改布局与可点击性。
/// </summary>
public sealed class ActiveOpacityConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture)
    {
        var inactive = parameter is string text
                       && double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed)
            ? parsed
            : 0.82;

        return value is true ? 1d : inactive;
    }

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}
