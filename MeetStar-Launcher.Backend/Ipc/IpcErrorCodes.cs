namespace MeetStar_Launcher.Backend.Ipc;

/// <summary>
/// IPC 稳定错误码。前端按此匹配分支，不得依赖 message 文本。
/// 契约定义见仓库根 contracts/README.md。
/// </summary>
public static class IpcErrorCodes
{
    public const string INVALID_REQUEST = "INVALID_REQUEST";
    public const string INVALID_PARAMS = "INVALID_PARAMS";
    public const string METHOD_NOT_FOUND = "METHOD_NOT_FOUND";
    public const string APP_NOT_FOUND = "APP_NOT_FOUND";
    public const string EXECUTABLE_NOT_FOUND = "EXECUTABLE_NOT_FOUND";
    public const string CONFIG_IO = "CONFIG_IO";
    public const string INTERNAL = "INTERNAL";

    // 账户相关（account.*）。私有账户模块缺席时只有 ACCOUNT_UNAVAILABLE 会出现。
    public const string ACCOUNT_UNAVAILABLE = "ACCOUNT_UNAVAILABLE";
    public const string ACCOUNT_INVALID_CREDENTIALS = "ACCOUNT_INVALID_CREDENTIALS";
    public const string ACCOUNT_SESSION_EXPIRED = "ACCOUNT_SESSION_EXPIRED";
    public const string ACCOUNT_NETWORK = "ACCOUNT_NETWORK";
    public const string ACCOUNT_SERVER = "ACCOUNT_SERVER";
    public const string ACCOUNT_STORAGE = "ACCOUNT_STORAGE";
    public const string ACCOUNT_UNSUPPORTED = "ACCOUNT_UNSUPPORTED";
    public const string ACCOUNT_VERIFICATION_REQUIRED = "ACCOUNT_VERIFICATION_REQUIRED";
}
