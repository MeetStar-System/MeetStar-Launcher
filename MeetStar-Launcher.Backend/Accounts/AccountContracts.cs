namespace MeetStar_Launcher.Backend.Accounts;

/// <summary>
/// 账户模块对宿主暴露的契约。实现可能来自不在本仓库的私有工程
/// （见 Accounts/PrivateAccountAdapter.cs），因此这里只定义宿主需要的数据形状，
/// 不含任何协议细节。
/// </summary>
public interface IAccountService : IDisposable
{
    /// <summary>私有账户模块是否参与编译并可用；为 false 时所有操作返回 ACCOUNT_UNAVAILABLE。</summary>
    public bool IsAvailable { get; }

    /// <summary>本地记住的邮箱（登录表单回填），无则为 null。</summary>
    public string? RememberedEmail { get; }

    /// <summary>当前登录状态。</summary>
    public AccountState GetState();

    /// <summary>邮箱密码登录。</summary>
    public Task<AccountState> SignInAsync(string email, string password, bool remember);

    /// <summary>用本地记住的凭据静默续期；无存档或失效时返回 null。</summary>
    public Task<AccountState?> RestoreAsync();

    /// <summary>登出并清除本地凭据。</summary>
    public Task SignOutAsync();

    public Task<AccountProfileInfo> GetProfileAsync();

    /// <summary>第三方绑定状态，固定返回 steam / epic / xbox 三项。</summary>
    public Task<IReadOnlyList<PlatformBinding>> GetBindingsAsync();

    /// <summary>绑定第三方平台；票据由平台上下文提供。</summary>
    public Task BindAsync(string platform, PlatformTicket ticket);

    public Task UnbindAsync(string platform);

    public Task RegisterAsync(RegistrationForm form);

    public Task<bool> GetNewsletterAsync();

    public Task SetNewsletterAsync(bool subscribed);

    public Task<EulaInfo> GetEulaAsync();
}

/// <summary>登录状态快照。不含任何 token —— 会话凭据不下发到渲染层。</summary>
public sealed record AccountState(
    bool SignedIn,
    string? UserId,
    string? TrustLevel,
    DateTimeOffset? ExpiresAt,
    string? Provider,
    bool Remembered,
    string? RememberedEmail);

/// <summary>账户资料。</summary>
public sealed record AccountProfileInfo(
    string? UserId,
    string? Email,
    string? DisplayName,
    string? Country,
    string? Language,
    DateTimeOffset? CreatedAt);

/// <summary>单个平台的绑定状态。</summary>
public sealed record PlatformBinding(string Platform, string? PlatformUserId, bool Linked);

/// <summary>绑定所需凭据，按平台取对应字段。</summary>
public sealed record PlatformTicket(
    int? AppId = null,
    string? Ticket = null,
    string? IdToken = null,
    string? XstsToken = null,
    string? XstsSignature = null);

/// <summary>注册表单。</summary>
public sealed record RegistrationForm(
    string Email,
    string Password,
    string Country,
    DateOnly DateOfBirth,
    bool MarketingPermission,
    bool LoyaltyProgram,
    bool PartnerAdvertising);

/// <summary>EULA 文档。</summary>
public sealed record EulaInfo(string? Title, string? Version, string? Body, string? Url);

/// <summary>
/// 账户操作的稳定失败信号。业务异常在私有模块内部表达，
/// 由适配层翻译成本类型，IPC 层据此产出错误码。
/// </summary>
public sealed class AccountFailureException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}
