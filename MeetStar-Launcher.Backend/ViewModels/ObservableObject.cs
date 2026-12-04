using System.ComponentModel;
using System.Runtime.CompilerServices;

namespace MeetStar_Launcher.Backend.ViewModels;

/// <summary>
/// 最小可用的属性变更通知基类。
///
/// 项目只有一个窗口、十来个视图模型，引入 MVVM 框架的收益抵不过多一个依赖与一套约定；
/// 这里只保留 <see cref="INotifyPropertyChanged"/> 与 <see cref="SetField{T}"/>。
/// </summary>
public abstract class ObservableObject : INotifyPropertyChanged
{
    public event PropertyChangedEventHandler? PropertyChanged;

    /// <summary>赋值并在值真的变化时通知。返回是否发生了变化，便于串联副作用。</summary>
    protected bool SetField<T>(ref T field, T value, [CallerMemberName] string? propertyName = null)
    {
        if (EqualityComparer<T>.Default.Equals(field, value)) return false;

        field = value;
        OnPropertyChanged(propertyName);
        return true;
    }

    protected void OnPropertyChanged([CallerMemberName] string? propertyName = null) =>
        PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(propertyName));

    /// <summary>通知一个由多个字段派生的属性。派生值不缓存，只在这里点名刷新。</summary>
    protected void Raise(params string[] propertyNames)
    {
        foreach (var name in propertyNames)
        {
            OnPropertyChanged(name);
        }
    }
}
