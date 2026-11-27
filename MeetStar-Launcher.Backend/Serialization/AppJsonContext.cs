using System.Text.Json.Serialization;
using MeetStar_Launcher.Backend.Ipc;
using MeetStar_Launcher.Backend.Models;

namespace MeetStar_Launcher.Backend.Serialization;

/// <summary>
/// System.Text.Json 源生成上下文。
/// 发布启用裁剪（PublishTrimmed）后反射序列化不可用，所有 IPC/配置 JSON 必须走本上下文；
/// 命名策略与契约一致（camelCase）。
/// 账户模块的载荷由其自有上下文（子模块内）序列化，宿主这里只经手 JsonElement。
/// </summary>
[JsonSourceGenerationOptions(
    PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase,
    WriteIndented = true,
    DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull)]
[JsonSerializable(typeof(List<LauncherApp>))]
[JsonSerializable(typeof(IpcRequest))]
[JsonSerializable(typeof(IpcResponse))]
[JsonSerializable(typeof(string[]))]
internal partial class AppJsonContext : JsonSerializerContext
{
}
