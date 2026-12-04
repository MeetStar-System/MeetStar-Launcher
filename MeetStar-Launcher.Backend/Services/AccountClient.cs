using System.Text.Json;
using System.Text.Json.Serialization.Metadata;

#if MEETSTAR_ACCOUNTS
using MeetStar.Launcher.Accounts;
#endif

namespace MeetStar_Launcher.Backend.Services;

/// <summary>账户模块交给宿主的一张方法表：方法名 → 处理器。</summary>
internal sealed class AccountModule
{
    public required string ModuleId { get; init; }

    public required IReadOnlyDictionary<string, Func<JsonElement?, Task<JsonElement?>>> Handlers { get; init; }

    /// <summary>持有模块实例以便退出时释放；账户缺席时为 null。</summary>
    public IDisposable? Owner { get; init; }
}

/// <summary>
/// 账户模块的宿主侧适配层。
///
/// 边界（来自 AGENTS.md 与账户子模块的约定）：
/// <list type="bullet">
///   <item>宿主不引用账户的任何数据类型，也不知道 account.* 的语义。</item>
///   <item>宿主只拿「方法名 → 处理器」表，把 JSON 原样转进转出；错误码由模块放在
///         <see cref="Exception.Data"/> 的 "ipc.code" 键上，宿主读出来即可。</item>
///   <item>模块缺席时这里的方法表为空，界面按「账户模块不可用」降级，主功能不受影响。</item>
/// </list>
///
/// 这套机制本来就是为跨进程 IPC 设计的，这里没有进程边界，但仍沿用同一套形状：
/// 账户子模块因此一行都不用改，将来若要拆回去也无需重写。
/// </summary>
public sealed class AccountClient : IDisposable
{
    private const string CodeKey = "ipc.code";

    private readonly Dictionary<string, Func<JsonElement?, Task<JsonElement?>>> _handlers;

    private bool _disposed;

    internal AccountClient(AccountModule? module)
    {
        _handlers = module is null
            ? []
            : new Dictionary<string, Func<JsonElement?, Task<JsonElement?>>>(module.Handlers);
        Module = module;
    }

    /// <summary>模块标识；缺席时为 null。界面据此决定是否渲染账户入口。</summary>
    public string? ModuleId => Module?.ModuleId;

    public bool IsAvailable => Module is not null;

    private AccountModule? Module { get; }

    /// <summary>
    /// 装配账户模块。子模块未检出时返回一个不可用的客户端，不是 null：
    /// 界面拿到 null 要在每处判空，拿到不可用客户端只需判 <see cref="IsAvailable"/>。
    /// </summary>
    public static AccountClient Create(string dataDirectory)
    {
#if MEETSTAR_ACCOUNTS
        try
        {
            var endpoint = AccountIpcEndpoint.Create(dataDirectory);
            return new AccountClient(new AccountModule
            {
                ModuleId = endpoint.ModuleId,
                Handlers = endpoint.Handlers,
                Owner = endpoint,
            });
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException
                                       or InvalidOperationException or ArgumentException)
        {
            // 会话目录不可写等：模块在但起不来，按不可用降级，主界面照常启动
            Diagnostics.Error("账户模块装配失败", ex);
            return new AccountClient(null);
        }
#else
        _ = dataDirectory;
        return new AccountClient(null);
#endif
    }

    /// <summary>
    /// 调用一个 account.* 方法。模块缺席、方法未注册、业务失败都抛出带稳定错误码的
    /// <see cref="AccountFault"/>；界面按 <see cref="AccountFault.Code"/> 分支。
    /// </summary>
    public async Task<JsonElement?> InvokeAsync(string method, object? parameters = null)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);

        if (_handlers.Count == 0)
        {
            throw new AccountFault("ACCOUNT_UNAVAILABLE", "当前构建未包含账户模块");
        }

        if (!_handlers.TryGetValue(method, out var handler))
        {
            throw new AccountFault("METHOD_NOT_FOUND", $"未知账户方法: {method}");
        }

        var payload = parameters is null
            ? (JsonElement?)null
            : JsonSerializer.SerializeToElement(parameters);

        try
        {
            return await handler(payload).ConfigureAwait(true);
        }
        catch (Exception ex) when (ex.Data[CodeKey] is string code)
        {
            throw new AccountFault(code, ex.Message);
        }
        catch (Exception ex) when (ex is InvalidOperationException or ArgumentException or IOException)
        {
            throw new AccountFault("INTERNAL", ex.Message);
        }
    }

    /// <summary>
    /// 取一个强类型结果。空结果返回 null。
    /// 走源生成的 <see cref="JsonTypeInfo{T}"/>：裁剪后反射反序列化不可靠，
    /// 调用方从 <see cref="AccountJsonContext"/> 上取对应的 typeInfo 传进来。
    /// </summary>
    public async Task<T?> InvokeAsync<T>(string method, JsonTypeInfo<T> typeInfo, object? parameters = null)
        where T : class
    {
        var element = await InvokeAsync(method, parameters).ConfigureAwait(true);
        return element is null ? null : element.Value.Deserialize(typeInfo);
    }

    public void Dispose()
    {
        if (_disposed) return;

        _disposed = true;
        Module?.Owner?.Dispose();
    }
}

/// <summary>账户调用的失败。Code 是跨仓契约里的稳定错误码，界面按它分支。</summary>
public sealed class AccountFault(string code, string message) : Exception(message)
{
    public string Code { get; } = code;

    /// <summary>模块未随构建分发。界面据此把账户区整块换成说明文案。</summary>
    public bool IsUnavailable => Code == "ACCOUNT_UNAVAILABLE";
}
