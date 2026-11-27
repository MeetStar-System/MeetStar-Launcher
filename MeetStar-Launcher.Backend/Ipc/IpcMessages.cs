using System.Text.Json;

namespace MeetStar_Launcher.Backend.Ipc;

/// <summary>IPC 请求信封：前端 postMessage({ id, method, params })。</summary>
public class IpcRequest
{
    public long? Id { get; set; }
    public string? Method { get; set; }
    public JsonElement? Params { get; set; }
}

/// <summary>IPC 响应信封：宿主 postMessage({ id, ok, result | error })。</summary>
public class IpcResponse
{
    public long Id { get; set; }
    public bool Ok { get; set; }

    /// <summary>预序列化的结果载荷（源生成上下文不支持 object 运行时类型分发）。</summary>
    public JsonElement? Result { get; set; }

    public IpcError? Error { get; set; }
}

/// <summary>IPC 错误载荷：code 为稳定错误码，message 仅供展示。</summary>
public class IpcError
{
    public string Code { get; set; } = string.Empty;
    public string Message { get; set; } = string.Empty;
}

/// <summary>携带稳定错误码的业务异常，由 IPC 层映射到响应。</summary>
public class IpcException : InvalidOperationException
{
    public string Code { get; }

    public IpcException(string code, string message) : base(message)
    {
        Code = code;
    }
}
