using System.Windows;
using System.Windows.Media;

namespace MeetStar_Launcher.Backend.Controls;

/// <summary>
/// Tabler 图标的几何表。数值是 <c>assets/icons-tabler.json</c> 里 24x24 viewBox 的 path 数据，
/// 一条 <c>d</c> 对应一个子路径（有的图标是多条）。
///
/// 为什么内联成 C# 而不引图标字体或图标包：
/// 项目只用 23 个图标，字体图标要额外一套字形文件并牺牲描边粗细的可调性；
/// 图标包则是又一个运行时依赖。Geometry.Parse 实测能全部解析（见迁移记录），
/// 编译期的字符串常量也比二进制资源更容易审阅。
/// </summary>
internal static class TablerIcons
{
    /// <summary>24x24 设计尺寸，与 Tabler 的 viewBox 一致。</summary>
    internal const double ViewBox = 24;

    /// <summary>描边宽度（按 viewBox 计）。Tabler 默认 2，这里取 1.7 让 16–20px 的图标更轻。</summary>
    internal const double StrokeWidth = 1.7;

    private static readonly Dictionary<string, string[]> Sources = new(StringComparer.Ordinal)
    {
        ["x"] = ["M18 6L6 18M6 6l12 12"],
        ["user"] = ["M8 7a4 4 0 1 0 8 0a4 4 0 0 0-8 0M6 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"],
        ["folder"] = ["M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2"],
        ["pencil"] = ["M4 20h4L18.5 9.5a2.828 2.828 0 1 0-4-4L4 16zm9.5-13.5l4 4"],
        ["dots"] =
        [
            "M4 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0m7 0a1 1 0 1 0 2 0a1 1 0 1 0-2 0"
            + "m7 0a1 1 0 1 0 2 0a1 1 0 1 0-2 0",
        ],
        ["player-play-filled"] = ["M6 4v16a1 1 0 0 0 1.524.852l13-8a1 1 0 0 0 0-1.704l-13-8A1 1 0 0 0 6 4"],
        ["chevron-right"] = ["m9 6l6 6l-6 6"],
        ["trash"] =
        [
            "M4 7h16m-10 4v6m4-6v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12"
            + "M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3",
        ],
        ["sun-filled"] =
        [
            "M12 19a1 1 0 0 1 .993.883L13 20v1a1 1 0 0 1-1.993.117L11 21v-1a1 1 0 0 1 1-1"
            + "m6.313-2.09l.094.083l.7.7a1 1 0 0 1-1.32 1.497l-.094-.083l-.7-.7a1 1 0 0 1 1.218-1.567z"
            + "m-11.306.083a1 1 0 0 1 .083 1.32l-.083.094l-.7.7a1 1 0 0 1-1.497-1.32l.083-.094l.7-.7a1 1 0 0 1 1.414 0"
            + "M4 11a1 1 0 0 1 .117 1.993L4 13H3a1 1 0 0 1-.117-1.993L3 11z"
            + "m17 0a1 1 0 0 1 .117 1.993L21 13h-1a1 1 0 0 1-.117-1.993L20 11z"
            + "M6.213 4.81l.094.083l.7.7a1 1 0 0 1-1.32 1.497l-.094-.083l-.7-.7A1 1 0 0 1 6.11 4.74z"
            + "m12.894.083a1 1 0 0 1 .083 1.32l-.083.094l-.7.7a1 1 0 0 1-1.497-1.32l.083-.094l.7-.7a1 1 0 0 1 1.414 0"
            + "M12 2a1 1 0 0 1 .993.883L13 3v1a1 1 0 0 1-1.993.117L11 4V3a1 1 0 0 1 1-1"
            + "m0 5a5 5 0 1 1-4.995 5.217L7 12l.005-.217A5 5 0 0 1 12 7",
        ],
        ["moon-filled"] =
        [
            "M12 1.992a10 10 0 1 0 9.236 13.838c.341-.82-.476-1.644-1.298-1.31"
            + "a6.5 6.5 0 0 1-6.864-10.787l.077-.08c.551-.63.113-1.653-.758-1.653h-.266l-.068-.006z",
        ],
        ["shield"] = ["M12 3a12 12 0 0 0 8.5 3A12 12 0 0 1 12 21A12 12 0 0 1 3.5 6A12 12 0 0 0 12 3"],
        ["device-gamepad-2"] =
        [
            "M12 5h3.5a5 5 0 0 1 0 10H10l-4.015 4.227a2.3 2.3 0 0 1-3.923-2.035l1.634-8.173A5 5 0 0 1 8.6 5z",
            "m14 15l4.07 4.284a2.3 2.3 0 0 0 3.925-2.023l-1.6-8.232",
            "M8 9v2m-1-1h2m5 0h2",
        ],
        ["refresh"] = ["M20 11A8.1 8.1 0 0 0 4.5 9M4 5v4h4m-4 4a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4"],
        ["radar-2"] =
        [
            "M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0",
            "M15.51 15.56A5 5 0 1 0 12 17",
            "M18.832 17.86A9 9 0 1 0 12 21m0-9v9",
        ],
        ["settings"] =
        [
            "M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066"
            + "c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756.426 1.756 2.924 0 3.35"
            + "a1.724 1.724 0 0 0-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37"
            + "a1.724 1.724 0 0 0-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0"
            + "a1.724 1.724 0 0 0-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37"
            + "a1.724 1.724 0 0 0-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35"
            + "a1.724 1.724 0 0 0 1.066-2.573c-.94-1.543.826-3.31 2.37-2.37"
            + "c1 .608 2.296.07 2.572-1.065",
            "M9 12a3 3 0 1 0 6 0a3 3 0 0 0-6 0",
        ],
        ["layout-sidebar"] = ["M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm5-2v16"],
        ["layout-grid"] =
        [
            "M4 5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"
            + "m10 0a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1z"
            + "M4 15a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"
            + "m10 0a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1z",
        ],
        ["home"] = ["M5 12H3l9-9l9 9h-2M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7", "M9 21v-6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v6"],
        ["palette"] =
        [
            "M12 21a9 9 0 0 1 0-18c4.97 0 9 3.582 9 8c0 1.06-.474 2.078-1.318 2.828S17.693 15 16.5 15H14"
            + "a2 2 0 0 0-1 3.75A1.3 1.3 0 0 1 12 21",
            "M7.5 10.5a1 1 0 1 0 2 0a1 1 0 1 0-2 0m4-3a1 1 0 1 0 2 0a1 1 0 1 0-2 0m4 3a1 1 0 1 0 2 0a1 1 0 1 0-2 0",
        ],
        ["rocket"] =
        [
            "M4 13a8 8 0 0 1 7 7a6 6 0 0 0 3-5a9 9 0 0 0 6-8a3 3 0 0 0-3-3a9 9 0 0 0-8 6a6 6 0 0 0-5 3",
            "M7 14a6 6 0 0 0-3 6a6 6 0 0 0 6-3m4-8a1 1 0 1 0 2 0a1 1 0 1 0-2 0",
        ],
        ["info-circle"] = ["M3 12a9 9 0 1 0 18 0a9 9 0 0 0-18 0m9-3h.01", "M11 12h1v4h1"],
        ["photo"] =
        [
            "M15 8h.01M3 6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z",
            "m3 16l5-5c.928-.893 2.072-.893 3 0l5 5",
            "m14 14l1-1c.928-.893 2.072-.893 3 0l3 3",
        ],
        ["check"] = ["m5 12l5 5L20 7"],
        ["plus"] = ["M12 5v14", "M5 12h14"],
    };

    private static readonly Dictionary<string, Geometry[]> Cache = new(StringComparer.Ordinal);

    /// <summary>取图标几何；未知名字返回空数组，画出来是空白而不是崩溃。</summary>
    internal static IReadOnlyList<Geometry> Get(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return [];

        if (Cache.TryGetValue(name, out var cached)) return cached;

        var geometries = new List<Geometry>();
        if (Sources.TryGetValue(name, out var paths))
        {
            foreach (var data in paths)
            {
                try
                {
                    var geometry = Geometry.Parse(data);
                    geometry.Freeze();
                    geometries.Add(geometry);
                }
                catch (FormatException)
                {
                    // 单个子路径解析失败只丢这一条，图标其余部分照画
                }
            }
        }

        var result = geometries.ToArray();
        Cache[name] = result;
        return result;
    }

    /// <summary>图标是否存在。界面据此决定用图标还是回退到首字母徽标。</summary>
    internal static bool Exists(string? name) => !string.IsNullOrWhiteSpace(name) && Sources.ContainsKey(name);
}
