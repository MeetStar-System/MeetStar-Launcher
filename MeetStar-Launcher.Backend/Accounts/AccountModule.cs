using MeetStar_Launcher.Backend.Ipc;

namespace MeetStar_Launcher.Backend.Accounts;

/// <summary>
/// 账户模块的装配点。私有实现在编译期不存在时（公开仓普通构建/CI），
/// 保持 <see cref="UnavailableAccountService"/>，界面据此展示"账户功能不可用"。
/// </summary>
public static partial class AccountModule
{
    private static IAccountService _service = new UnavailableAccountService();

    public static IAccountService Service => _service;

    public static bool IsAvailable => _service.IsAvailable;

    /// <summary>装配私有实现；未参与编译时该方法体为空（部分方法调用被编译器移除）。</summary>
    public static void Initialize(string dataDirectory) => InitializePrivate(dataDirectory);

    /// <summary>由 Accounts/PrivateAccountAdapter.cs 实现，仅在该文件参与编译时存在。</summary>
    static partial void InitializePrivate(string dataDirectory);

    internal static void Register(IAccountService service) => _service = service;
}

/// <summary>
/// 私有账户模块缺席时的降级实现：所有操作以 ACCOUNT_UNAVAILABLE 失败，
/// 状态查询返回未登录，避免界面因异常空白。
/// </summary>
internal sealed class UnavailableAccountService : IAccountService
{
    public bool IsAvailable => false;

    public string? RememberedEmail => null;

    public AccountState GetState() => new(
        SignedIn: false, UserId: null, TrustLevel: null,
        ExpiresAt: null, Provider: null, Remembered: false, RememberedEmail: null);

    public Task<AccountState> SignInAsync(string email, string password, bool remember) => throw Unavailable();

    public Task<AccountState?> RestoreAsync() => Task.FromResult<AccountState?>(null);

    public Task SignOutAsync() => Task.CompletedTask;

    public Task<AccountProfileInfo> GetProfileAsync() => throw Unavailable();

    public Task<IReadOnlyList<PlatformBinding>> GetBindingsAsync() => throw Unavailable();

    public Task BindAsync(string platform, PlatformTicket ticket) => throw Unavailable();

    public Task UnbindAsync(string platform) => throw Unavailable();

    public Task RegisterAsync(RegistrationForm form) => throw Unavailable();

    public Task<bool> GetNewsletterAsync() => throw Unavailable();

    public Task SetNewsletterAsync(bool subscribed) => throw Unavailable();

    public Task<EulaInfo> GetEulaAsync() => throw Unavailable();

    public void Dispose()
    {
    }

    private static AccountFailureException Unavailable() =>
        new(IpcErrorCodes.ACCOUNT_UNAVAILABLE, "账户模块不可用");
}
