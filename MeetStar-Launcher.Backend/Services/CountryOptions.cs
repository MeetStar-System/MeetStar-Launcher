using System.Globalization;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>
/// 注册表单的国家/地区选项。
///
/// 只存 ISO 3166-1 alpha-2 码清单，显示名用 <see cref="CultureInfo"/> 的原生显示名生成：
/// 手写 250 条译名等于自己维护一份过期翻译，还会把英文界面钉死在中文上。
/// 排序按当前界面语言（zh 按拼音、en 按字母）。
/// </summary>
public static class CountryOptions
{
    /// <summary>Paradox 注册接口按两位国家码收取；清单来自账户子模块的契约（旧前端 countries.ts）。</summary>
    private static readonly string[] Codes =
    [
        "AL", "DZ", "AF", "AR", "AE", "AW", "OM", "AZ", "EG", "ET", "IE", "EE", "AD", "AO", "AI",
        "AG", "AT", "AX", "AU", "BB", "PG", "BS", "PK", "PY", "PS", "BH", "PA", "BR", "BY", "BM",
        "BG", "MP", "MK", "BJ", "BE", "IS", "PR", "PL", "BA", "BO", "BZ", "BW", "BQ", "BT", "BF",
        "BI", "BV", "KP", "GQ", "DK", "DE", "TL", "TG", "DO", "DM", "RU", "EC", "ER", "FR", "FO",
        "PF", "GF", "TF", "MF", "VA", "PH", "FJ", "FI", "CV", "FK", "GM", "CG", "CD", "CO", "CR",
        "GD", "GL", "GE", "GG", "CU", "GP", "GU", "GY", "KZ", "HT", "KR", "NL", "HM", "ME", "HN",
        "KI", "DJ", "KG", "GN", "GW", "CA", "GH", "GA", "KH", "CZ", "ZW", "CM", "QA", "KY", "CC",
        "KM", "XK", "CI", "KW", "HR", "KE", "CK", "CW", "LV", "LS", "LA", "LB", "LT", "LR", "LY",
        "LI", "RE", "LU", "RW", "RO", "MG", "IM", "MV", "MT", "MW", "MY", "ML", "MH", "MQ", "YT",
        "MU", "MR", "US", "UM", "AS", "VI", "MN", "MS", "BD", "PE", "FM", "MM", "MD", "MA", "MC",
        "MZ", "MX", "NA", "ZA", "AQ", "GS", "SS", "NR", "NI", "NP", "NE", "NG", "NU", "NO", "NF",
        "PW", "PN", "PT", "JP", "SE", "CH", "SV", "WS", "RS", "SL", "SN", "CY", "SC", "SA", "BL",
        "CX", "ST", "SH", "KN", "LC", "SX", "SM", "PM", "VC", "LK", "SK", "SI", "SJ", "SZ", "SD",
        "SR", "SB", "SO", "TJ", "TH", "TZ", "TO", "TC", "TT", "TN", "TV", "TR", "TM", "TK", "WF",
        "VU", "GT", "VE", "BN", "UG", "UA", "UY", "UZ", "ES", "EH", "GR", "SG", "NC", "NZ", "HU",
        "SY", "JM", "AM", "YE", "IQ", "IR", "IL", "IT", "IN", "ID", "GB", "VG", "IO", "JO", "VN",
        "ZM", "JE", "TD", "GI", "CL", "CF", "CN", "MO", "TW", "HK",
    ];

    /// <summary>一个选项：Value 是两位码，Label 是按当前界面语言的显示名。</summary>
    public sealed record Option(string Value, string Label);

    /// <summary>按当前 UI 语言生成排好序的选项。每次调用重新生成：切换语言后重新打开面板即可看到新顺序。</summary>
    public static IReadOnlyList<Option> Build()
    {
        var culture = CultureInfo.CurrentUICulture;

        var list = new List<Option>(Codes.Length);
        foreach (var code in Codes)
        {
            var label = TryDisplayName(code, culture);
            list.Add(new Option(code, label));
        }

        // 按 Label 用当前文化排序：zh 走拼音序，en 走字母序，跟随界面语言
        var comparer = culture.CompareInfo;
        list.Sort((a, b) => comparer.Compare(a.Label, b.Label));
        return list;
    }

    private static string TryDisplayName(string code, CultureInfo culture)
    {
        try
        {
            // .NET 的 RegionInfo 名称显示跟随当前线程文化，等价于 Intl.DisplayNames([locale])
            var region = new RegionInfo(code);
            return region.DisplayName;
        }
        catch (ArgumentException)
        {
            return code;
        }
    }
}
