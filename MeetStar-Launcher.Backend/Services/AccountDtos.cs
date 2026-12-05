using System.Text.Json.Serialization;

namespace MeetStar_Launcher.Backend.Services;

/// <summary>
/// account.* 的载荷形状。字段名必须与账户子模块下发的 JSON（camelCase）一致。
///
/// 宿主不引用账户程序集的类型（模块可以缺席），所以这些 DTO 在宿主侧各留一份；
/// 两边对不上的风险由契约文件与反序列化的「缺字段即 null」兜住。
/// </summary>
public sealed class AccountStateDto
{
    public bool SignedIn { get; set; }

    public string? UserId { get; set; }

    public string? TrustLevel { get; set; }

    public string? ExpiresAt { get; set; }

    public string? Provider { get; set; }

    public bool Remembered { get; set; }

    public string? RememberedEmail { get; set; }
}

public sealed class AccountProfileDto
{
    public string? UserId { get; set; }

    public string? Email { get; set; }

    public string? DisplayName { get; set; }

    public string? Country { get; set; }

    public string? Language { get; set; }

    public string? CreatedAt { get; set; }
}

public sealed class PlatformBindingDto
{
    public string Platform { get; set; } = string.Empty;

    public string? PlatformUserId { get; set; }

    public bool Linked { get; set; }
}

public sealed class PlatformStatusDto
{
    public string Platform { get; set; } = string.Empty;

    public bool Ready { get; set; }

    public string? Reason { get; set; }
}

public sealed class EulaInfoDto
{
    public string? Title { get; set; }

    public string? Version { get; set; }

    public string? Body { get; set; }

    public string? Url { get; set; }
}

public sealed class SteamGameDto
{
    public int AppId { get; set; }

    public string Name { get; set; } = string.Empty;

    public string InstallDir { get; set; } = string.Empty;
}

public sealed class EpicDeviceCodeDto
{
    public string UserCode { get; set; } = string.Empty;

    public string VerificationUri { get; set; } = string.Empty;

    public string VerificationUriComplete { get; set; } = string.Empty;

    public int ExpiresIn { get; set; }
}

public sealed class EpicAuthStatusDto
{
    public string State { get; set; } = "idle";

    public string? Message { get; set; }
}

/// <summary>account.* DTO 的源生成上下文。裁剪后反射反序列化不可靠，全部走这里。</summary>
[JsonSourceGenerationOptions(
    PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase,
    DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull)]
[JsonSerializable(typeof(AccountStateDto))]
[JsonSerializable(typeof(AccountProfileDto))]
[JsonSerializable(typeof(List<PlatformBindingDto>))]
[JsonSerializable(typeof(List<PlatformStatusDto>))]
[JsonSerializable(typeof(List<SteamGameDto>))]
[JsonSerializable(typeof(EulaInfoDto))]
[JsonSerializable(typeof(EpicDeviceCodeDto))]
[JsonSerializable(typeof(EpicAuthStatusDto))]
[JsonSerializable(typeof(bool))]
[JsonSerializable(typeof(string))]
internal partial class AccountJsonContext : JsonSerializerContext
{
    // 源生成按声明类型生成 TypeInfo 属性：List<PlatformBindingDto> 生成 ListPlatformBindingDto，
    // 命名规则为「剥掉泛型 List 前缀后的类型名」，与 AccountClient.InvokeAsync 的调用约定一致。
}
