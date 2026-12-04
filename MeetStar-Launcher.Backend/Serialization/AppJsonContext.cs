using System.Text.Json.Serialization;

namespace MeetStar_Launcher.Backend.Serialization;

/// <summary>
/// System.Text.Json 源生成上下文。
/// 发布启用裁剪（PublishTrimmed）后反射序列化不可用，所有配置 JSON 必须走本上下文；
/// 命名策略与配置文件一致（camelCase）。
/// </summary>
[JsonSourceGenerationOptions(
    PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase,
    WriteIndented = true,
    DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull)]
[JsonSerializable(typeof(List<Models.LauncherApp>))]
[JsonSerializable(typeof(Models.AppearanceSettings))]
internal partial class AppJsonContext : JsonSerializerContext
{
}
