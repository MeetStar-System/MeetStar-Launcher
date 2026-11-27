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

    // 账户相关（account.*）的错误码由账户模块定义，见私有子模块
    // MeetStar-Launcher.Accounts 的 AccountIpcCodes；本仓不持有账户语义。
}
