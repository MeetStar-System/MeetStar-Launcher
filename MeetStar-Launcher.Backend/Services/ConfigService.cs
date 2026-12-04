using System.Text.Encodings.Web;
using System.Text.Json;
using MeetStar_Launcher.Backend.Models;
using MeetStar_Launcher.Backend.Serialization;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>
/// 负责读写启动器配置（应用列表与外观设置），保存为 JSON。
/// 配置位置：<c>%LOCALAPPDATA%\MeetStar-Launcher\config.json</c> 与 <c>appearance.json</c>。
/// JSON 走 AppJsonContext 源生成（裁剪安全），仅覆盖 Encoder 保持中文可读。
/// </summary>
public class ConfigService
{
    private static readonly JsonSerializerOptions JsonOptions = new(AppJsonContext.Default.Options)
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    /// <summary>设置文件的读写与配置文件同级：同一目录打包备份才有意义。</summary>
    public static string DefaultDirectory => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "MeetStar-Launcher");

    private static string ConfigFilePath => Path.Combine(DefaultDirectory, "config.json");

    private static string AppearanceFilePath => Path.Combine(DefaultDirectory, "appearance.json");

    /// <summary>加载应用列表；配置不存在时创建默认空配置。</summary>
    public List<LauncherApp> LoadApps()
    {
        if (!File.Exists(ConfigFilePath))
        {
            SaveApps([]);
            return [];
        }

        var json = File.ReadAllText(ConfigFilePath);
        return JsonSerializer.Deserialize(json, AppJsonContext.Default.ListLauncherApp) ?? [];
    }

    /// <summary>保存应用列表。</summary>
    public void SaveApps(IEnumerable<LauncherApp> apps)
    {
        Directory.CreateDirectory(DefaultDirectory);
        File.WriteAllText(ConfigFilePath, JsonSerializer.Serialize(apps.ToList(), JsonOptions));
    }

    /// <summary>配置文件完整路径（供设置页展示与「打开目录」定位）。</summary>
    public string ConfigFilePathForDisplay() => ConfigFilePath;

    /// <summary>
    /// 读设置。文件缺席、损坏或被别的东西改成非对象时一律回落到默认值：
    /// 外观读不出来不该阻止启动，界面按默认档渲染即可。
    /// </summary>
    public AppearanceSettings LoadAppearance()
    {
        try
        {
            if (!File.Exists(AppearanceFilePath)) return new AppearanceSettings();

            var json = File.ReadAllText(AppearanceFilePath);
            return JsonSerializer.Deserialize(json, AppJsonContext.Default.AppearanceSettings)
                   ?? new AppearanceSettings();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            return new AppearanceSettings();
        }
    }

    /// <summary>保存设置。写失败向上抛：界面要能告出「设置没存住」而不是静默丢失。</summary>
    public void SaveAppearance(AppearanceSettings settings)
    {
        Directory.CreateDirectory(DefaultDirectory);
        File.WriteAllText(AppearanceFilePath, JsonSerializer.Serialize(settings, JsonOptions));
    }
}
