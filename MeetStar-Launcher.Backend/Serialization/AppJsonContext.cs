using System.Text.Json.Serialization;
using MeetStar_Launcher.Backend.Accounts;
using MeetStar_Launcher.Backend.Ipc;
using MeetStar_Launcher.Backend.Models;

namespace MeetStar_Launcher.Backend.Serialization;

/// <summary>
/// System.Text.Json 源生成上下文。
/// 发布启用裁剪（PublishTrimmed）后反射序列化不可用，所有 IPC/配置 JSON 必须走本上下文；
/// 命名策略与契约一致（camelCase）。
/// </summary>
[JsonSourceGenerationOptions(
    PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase,
    WriteIndented = true,
    DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull)]
[JsonSerializable(typeof(List<LauncherApp>))]
[JsonSerializable(typeof(IpcRequest))]
[JsonSerializable(typeof(IpcResponse))]
[JsonSerializable(typeof(AccountState))]
[JsonSerializable(typeof(AccountProfileInfo))]
[JsonSerializable(typeof(List<PlatformBinding>))]
[JsonSerializable(typeof(EulaInfo))]
internal partial class AppJsonContext : JsonSerializerContext
{
}
