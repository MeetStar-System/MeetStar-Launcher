using System.Text.Json;
using System.Text.Json.Serialization.Metadata;
using MeetStar_Launcher.Backend.Models;
using MeetStar_Launcher.Backend.Serialization;
using MeetStar_Launcher.Backend.Services;

namespace MeetStar_Launcher.Backend.Ipc;

/// <summary>
/// 前端 ↔ 宿主的 IPC 消息分发器。
/// 协议：前端 postMessage({ id, method, params })，宿主回 { id, ok, result | error:{code,message} }。
/// 职责边界：请求校验、错误码映射、方法路由；业务逻辑在 Services，本层不拼装业务协议。
/// 可选功能模块（如账户）不在此实现，由模块自行注册方法表，宿主只负责挂载。
/// JSON 全部走 AppJsonContext 源生成（裁剪安全），结果载荷预序列化为 JsonElement。
/// </summary>
public class IpcDispatcher
{
    private readonly ConfigService _configService;
    private readonly AppLauncherService _launcherService;
    private readonly DialogService _dialogService;
    private readonly ParadoxDetectionService _detectionService;
    private readonly SteamArtworkService _artworkService;
    private readonly GameVersionService _versionService;
    private readonly IWindowController _window;
    private readonly Dictionary<string, Func<JsonElement?, Task<JsonElement?>>> _handlers = new();
    private readonly List<string> _externalModules = new();

    public IpcDispatcher(ConfigService configService, AppLauncherService launcherService,
        DialogService dialogService, ParadoxDetectionService detectionService,
        SteamArtworkService artworkService, GameVersionService versionService, IWindowController window)
    {
        _configService = configService;
        _launcherService = launcherService;
        _dialogService = dialogService;
        _detectionService = detectionService;
        _artworkService = artworkService;
        _versionService = versionService;
        _window = window;

        Register("modules.list", _ => Task.FromResult<JsonElement?>(
            JsonSerializer.SerializeToElement(_externalModules.ToArray(), AppJsonContext.Default.StringArray)));
        Register("apps.load", _ => Task.FromResult(
            ToJsonElement(_configService.LoadApps(), AppJsonContext.Default.ListLauncherApp)));
        Register("apps.detectParadox", _ => Task.FromResult(
            ToJsonElement(_detectionService.Detect(), AppJsonContext.Default.ListLauncherApp)));
        Register("apps.save", SaveAppsAsync);
        Register("app.launch", LaunchAppAsync);
        Register("app.version", GameVersionAsync);
        Register("artwork.get", ArtworkGetAsync);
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
    }

    /// <summary>已挂载的可选模块标识（modules.list 的数据来源）。</summary>
    public IReadOnlyList<string> Modules => _externalModules;

    /// <summary>
    /// 挂载可选功能模块的方法表（如 account.*）。方法语义由模块自己解释，
    /// 宿主只做路由；与内置方法重名视为装配错误而非静默覆盖，避免模块劫持核心方法。
    /// 注册成功后模块标识出现在 modules.list 中，前端据此决定是否渲染该模块的界面。
    /// </summary>
    public void RegisterExternal(
        string moduleId, IReadOnlyDictionary<string, Func<JsonElement?, Task<JsonElement?>>> handlers)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(moduleId);
        ArgumentNullException.ThrowIfNull(handlers);

        var conflicts = handlers.Keys.Where(_handlers.ContainsKey).ToArray();
        if (conflicts.Length > 0)
        {
            throw new InvalidOperationException(
                $"IPC 方法重复注册：{string.Join(", ", conflicts)}（模块 {moduleId}）");
        }

        foreach (var (method, handler) in handlers)
        {
            _handlers[method] = handler;
        }

        if (!_externalModules.Contains(moduleId))
        {
            _externalModules.Add(moduleId);
        }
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
                                   or IOException or InvalidOperationException)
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

    private Task<JsonElement?> GameVersionAsync(JsonElement? request)
    {
        if (request is not { ValueKind: JsonValueKind.Object } payload)
        {
            throw new ArgumentException("app.version 的 params 须为对象");
        }

        var executablePath = RequirePropertyString(
            payload, "executablePath", "app.version 的 executablePath 须为非空字符串");

        var version = _versionService.GetVersion(executablePath);
        return Task.FromResult<JsonElement?>(
            version is null ? null : JsonSerializer.SerializeToElement(version));
    }

    private async Task<JsonElement?> ArtworkGetAsync(JsonElement? request)
    {
        if (request is not { ValueKind: JsonValueKind.Object } payload)
        {
            throw new ArgumentException("artwork.get 的 params 须为对象");
        }

        var executablePath = RequirePropertyString(
            payload, "executablePath", "artwork.get 的 executablePath 须为非空字符串");
        var locale = ReadOptionalPropertyString(
            payload, "locale", "artwork.get 的 locale 须为字符串");

        var dataUrl = _artworkService.GetArtwork(executablePath, locale);
        return dataUrl is null ? null : JsonSerializer.SerializeToElement(dataUrl);
    }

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

    private static string RequirePropertyString(JsonElement payload, string property, string message)
    {
        if (!payload.TryGetProperty(property, out var value) || value.ValueKind != JsonValueKind.String)
        {
            throw new ArgumentException(message);
        }

        var text = value.GetString();
        return string.IsNullOrWhiteSpace(text) ? throw new ArgumentException(message) : text;
    }

    private static string? ReadOptionalPropertyString(JsonElement payload, string property, string message)
    {
        if (!payload.TryGetProperty(property, out var value) || value.ValueKind == JsonValueKind.Null)
        {
            return null;
        }

        return value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : throw new ArgumentException(message);
    }

    private static IpcException CreateAppNotFoundException(string name) =>
        new(IpcErrorCodes.APP_NOT_FOUND, $"应用不存在: {name}");

    /// <summary>
    /// 可选功能模块借 <see cref="Exception.Data"/> 传递稳定错误码时使用的键。
    /// 宿主与模块无编译期依赖（模块可能缺席），无法共享异常类型，因此约定用数据键通信；
    /// 模块侧对应 AccountIpcFault.CodeKey。
    /// </summary>
    private const string ExternalModuleCodeKey = "ipc.code";

    private static string MapErrorCode(Exception ex) => ex switch
    {
        IpcException ipc => ipc.Code,
        _ when ex.Data[ExternalModuleCodeKey] is string code => code,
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
