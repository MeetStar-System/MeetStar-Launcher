using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization.Metadata;
using MeetStar_Launcher.Backend.Accounts;
using MeetStar_Launcher.Backend.Models;
using MeetStar_Launcher.Backend.Serialization;
using MeetStar_Launcher.Backend.Services;

namespace MeetStar_Launcher.Backend.Ipc;

/// <summary>
/// 前端 ↔ 宿主的 IPC 消息分发器。
/// 协议：前端 postMessage({ id, method, params })，宿主回 { id, ok, result | error:{code,message} }。
/// 职责边界：请求校验、错误码映射、方法路由；业务逻辑在 Services，本层不拼装业务协议。
/// JSON 全部走 AppJsonContext 源生成（裁剪安全），结果载荷预序列化为 JsonElement。
/// </summary>
public class IpcDispatcher
{
    private readonly ConfigService _configService;
    private readonly AppLauncherService _launcherService;
    private readonly DialogService _dialogService;
    private readonly IWindowController _window;
    private readonly IAccountService _account;
    private readonly Dictionary<string, Func<JsonElement?, Task<JsonElement?>>> _handlers = new();

    public IpcDispatcher(ConfigService configService, AppLauncherService launcherService,
        DialogService dialogService, IWindowController window, IAccountService account)
    {
        _configService = configService;
        _launcherService = launcherService;
        _dialogService = dialogService;
        _window = window;
        _account = account;

        Register("apps.load", _ => Task.FromResult(
            ToJsonElement(_configService.LoadApps(), AppJsonContext.Default.ListLauncherApp)));
        Register("apps.save", SaveAppsAsync);
        Register("app.launch", LaunchAppAsync);
        Register("config.openFolder", _ => Task.FromResult(Run(OpenConfigFolder)));
        Register("config.getPath", _ =>
            Task.FromResult<JsonElement?>(JsonSerializer.SerializeToElement(_configService.ConfigFilePathForDisplay())));
        Register("dialog.pickExecutable", _ =>
            Task.FromResult<JsonElement?>(JsonSerializer.SerializeToElement(_dialogService.PickExecutable())));
        Register("dialog.pickFolder", _ =>
            Task.FromResult<JsonElement?>(JsonSerializer.SerializeToElement(_dialogService.PickFolder())));
        Register("dialog.pickImage", _ =>
            Task.FromResult<JsonElement?>(JsonSerializer.SerializeToElement(_dialogService.PickImage())));
        Register("window.minimize", _ => Task.FromResult(Run(_window.MinimizeWindow)));
        Register("window.toggleMaximize", _ =>
            Task.FromResult<JsonElement?>(JsonSerializer.SerializeToElement(_window.ToggleMaximizeWindow())));
        Register("window.close", _ => Task.FromResult(Run(_window.CloseWindow)));

        // 账户：account.* 全部经 IAccountService。私有账户模块缺席时实现为降级服务，
        // 查询返回未登录、写操作抛 ACCOUNT_UNAVAILABLE。
        Register("account.state", _ =>
            Task.FromResult(ToJsonElement(_account.GetState(), AppJsonContext.Default.AccountState)));
        Register("account.signIn", SignInAsync);
        Register("account.restore", async _ =>
        {
            var state = await _account.RestoreAsync();
            return state is null ? null : ToJsonElement(state, AppJsonContext.Default.AccountState);
        });
        Register("account.signOut", _ => RunAsync(_account.SignOutAsync));
        Register("account.profile", _ => Fetch(_account.GetProfileAsync(), AppJsonContext.Default.AccountProfileInfo));
        Register("account.bindings", async _ =>
            ToJsonElement((await _account.GetBindingsAsync()).ToList(), AppJsonContext.Default.ListPlatformBinding));
        Register("account.bind", BindAsync);
        Register("account.unbind", UnbindAsync);
        Register("account.register", RegisterAccountAsync);
        Register("account.newsletter.get", async _ =>
            JsonSerializer.SerializeToElement(await _account.GetNewsletterAsync()));
        Register("account.newsletter.set", SetNewsletterAsync);
        Register("account.eula", _ => Fetch(_account.GetEulaAsync(), AppJsonContext.Default.EulaInfo));
    }

    private void Register(string method, Func<JsonElement?, Task<JsonElement?>> handler) =>
        _handlers.Add(method, handler);

    /// <summary>处理一条请求并返回响应 JSON；不是合法请求时返回 null（不回复）。</summary>
    public async Task<string?> HandleAsync(string? requestJson)
    {
        if (string.IsNullOrWhiteSpace(requestJson))
        {
            return null;
        }

        IpcRequest? request;
        try
        {
            request = JsonSerializer.Deserialize(requestJson, AppJsonContext.Default.IpcRequest);
        }
        catch (JsonException)
        {
            return Fail(0, IpcErrorCodes.INVALID_REQUEST, "请求不是有效的 JSON 消息");
        }

        // 缺少 id 的消息无法关联回调用方，不回复
        if (request?.Id is null)
        {
            return null;
        }

        if (request.Method is null || !_handlers.TryGetValue(request.Method, out var handler))
        {
            return Fail(request.Id.Value, IpcErrorCodes.METHOD_NOT_FOUND, $"未知方法: {request.Method}");
        }

        try
        {
            var result = await handler(request.Params);
            return JsonSerializer.Serialize(
                new IpcResponse { Id = request.Id.Value, Ok = true, Result = result },
                AppJsonContext.Default.IpcResponse);
        }
        catch (Exception ex) when (ex is FileNotFoundException or ArgumentException or JsonException
                                   or IOException or InvalidOperationException or AccountFailureException)
        {
            return Fail(request.Id.Value, MapErrorCode(ex), ex.Message);
        }
        catch (Exception)
        {
            return Fail(request.Id.Value, IpcErrorCodes.INTERNAL, "内部错误");
        }
    }

    private async Task<JsonElement?> SaveAppsAsync(JsonElement? request)
    {
        var apps = DeserializeApps(request);
        _configService.SaveApps(apps);
        return null;
    }

    private async Task<JsonElement?> LaunchAppAsync(JsonElement? request)
    {
        var name = RequireString(request, "app.launch 的 params 须为应用名字符串");
        var app = _configService.LoadApps()
            .FirstOrDefault(a => a.Name == name)
            ?? throw CreateAppNotFoundException(name);

        _launcherService.Launch(app);
        return null;
    }

    private async Task<JsonElement?> SignInAsync(JsonElement? request)
    {
        const string method = "account.signIn";
        var p = RequireObject(request, method);
        var email = RequireStringField(p, "email", method);
        var password = RequireStringField(p, "password", method);
        var remember = OptionalBool(p, "remember");

        var state = await _account.SignInAsync(email, password, remember);
        return ToJsonElement(state, AppJsonContext.Default.AccountState);
    }

    private async Task<JsonElement?> BindAsync(JsonElement? request)
    {
        const string method = "account.bind";
        var p = RequireObject(request, method);
        var platform = RequireStringField(p, "platform", method);

        var ticket = new PlatformTicket(
            OptionalInt(p, "appId"),
            OptionalString(p, "ticket"),
            OptionalString(p, "idToken"),
            OptionalString(p, "xstsToken"),
            OptionalString(p, "xstsSignature"));

        await _account.BindAsync(platform, ticket);
        return null;
    }

    private async Task<JsonElement?> UnbindAsync(JsonElement? request)
    {
        const string method = "account.unbind";
        var platform = RequireStringField(RequireObject(request, method), "platform", method);
        await _account.UnbindAsync(platform);
        return null;
    }

    private async Task<JsonElement?> RegisterAccountAsync(JsonElement? request)
    {
        const string method = "account.register";
        var p = RequireObject(request, method);

        var email = RequireStringField(p, "email", method);
        var password = RequireStringField(p, "password", method);
        var country = RequireStringField(p, "country", method);
        var dateOfBirthText = RequireStringField(p, "dateOfBirth", method);

        if (!DateOnly.TryParseExact(dateOfBirthText, "yyyy-MM-dd", CultureInfo.InvariantCulture,
                DateTimeStyles.None, out var dateOfBirth))
        {
            throw new ArgumentException($"{method} 的 dateOfBirth 须为 yyyy-MM-dd");
        }

        await _account.RegisterAsync(new RegistrationForm(
            email, password, country, dateOfBirth,
            OptionalBool(p, "marketingPermission"),
            OptionalBool(p, "loyaltyProgram"),
            OptionalBool(p, "partnerAdvertising")));
        return null;
    }

    private async Task<JsonElement?> SetNewsletterAsync(JsonElement? request)
    {
        const string method = "account.newsletter.set";
        var p = RequireObject(request, method);

        if (!p.TryGetProperty("subscribed", out var value)
            || value.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
        {
            throw new ArgumentException($"{method} 的 subscribed 须为布尔值");
        }

        await _account.SetNewsletterAsync(value.GetBoolean());
        return null;
    }

    private static JsonElement RequireObject(JsonElement? request, string method) =>
        request is { ValueKind: JsonValueKind.Object } obj
            ? obj
            : throw new ArgumentException($"{method} 的 params 须为对象");

    private static string RequireStringField(JsonElement obj, string name, string method)
    {
        if (!obj.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.String)
        {
            throw new ArgumentException($"{method} 缺少字符串参数 {name}");
        }

        return value.GetString() ?? string.Empty;
    }

    private static string? OptionalString(JsonElement obj, string name) =>
        obj.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private static bool OptionalBool(JsonElement obj, string name) =>
        obj.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.True;

    private static int? OptionalInt(JsonElement obj, string name) =>
        obj.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number
            && value.TryGetInt32(out var number)
            ? number
            : null;

    private void OpenConfigFolder()
    {
        var path = _configService.ConfigFilePathForDisplay();
        System.Diagnostics.Process.Start("explorer.exe", $"/select,\"{path}\"");
    }

    private static JsonElement? Run(Action action)
    {
        action();
        return null;
    }

    private static async Task<JsonElement?> RunAsync(Func<Task> action)
    {
        await action();
        return null;
    }

    private static async Task<JsonElement?> Fetch<T>(Task<T> task, JsonTypeInfo<T> typeInfo)
        where T : class =>
        ToJsonElement(await task, typeInfo);

    private static JsonElement? ToJsonElement<T>(T value, JsonTypeInfo<T> typeInfo)
        where T : class =>
        value is null ? null : JsonSerializer.SerializeToElement(value, typeInfo);

    private List<LauncherApp> DeserializeApps(JsonElement? request)
    {
        if (request is not { ValueKind: JsonValueKind.Array })
        {
            throw new ArgumentException("apps.save 的 params 须为应用数组");
        }

        try
        {
            return request.Value.Deserialize(AppJsonContext.Default.ListLauncherApp)
                   ?? throw new ArgumentException("应用数组不能为 null");
        }
        catch (JsonException ex)
        {
            throw new ArgumentException($"应用数据不符合 LauncherApp 结构: {ex.Message}", ex);
        }
    }

    private static string RequireString(JsonElement? request, string message)
    {
        if (request is not { ValueKind: JsonValueKind.String })
        {
            throw new ArgumentException(message);
        }
        return request.Value.GetString() ?? throw new ArgumentException(message);
    }

    private static IpcException CreateAppNotFoundException(string name) =>
        new(IpcErrorCodes.APP_NOT_FOUND, $"应用不存在: {name}");

    private static string MapErrorCode(Exception ex) => ex switch
    {
        IpcException ipc => ipc.Code,
        AccountFailureException account => account.Code,
        FileNotFoundException => IpcErrorCodes.EXECUTABLE_NOT_FOUND,
        ArgumentException => IpcErrorCodes.INVALID_PARAMS,
        JsonException => IpcErrorCodes.INVALID_PARAMS,
        IOException => IpcErrorCodes.CONFIG_IO,
        _ => IpcErrorCodes.INTERNAL,
    };

    private static string Fail(long id, string code, string message) =>
        JsonSerializer.Serialize(
            new IpcResponse
            {
                Id = id,
                Ok = false,
                Error = new IpcError { Code = code, Message = message },
            },
            AppJsonContext.Default.IpcResponse);
}
