using MeetStar.Launcher.Accounts;
using MeetStar_Launcher.Backend.Ipc;

namespace MeetStar_Launcher.Backend.Accounts;

/// <summary>
/// 私有账户模块的适配层。该文件只在注入私有工程时参与编译（见 csproj 的
/// MeetStarAccountsProject 条件），公开仓的普通构建不包含它。
/// 职责：把私有库的类型/错误分类翻译成宿主契约，业务逻辑不在这里。
/// </summary>
public static partial class AccountModule
{
    static partial void InitializePrivate(string dataDirectory) =>
        Register(new PrivateAccountService(new AccountService(dataDirectory)));
}

internal sealed class PrivateAccountService(AccountService inner) : IAccountService
{
    public bool IsAvailable => true;

    public string? RememberedEmail => inner.RememberedEmail;

    public AccountState GetState() => ToState(inner.Current);

    public async Task<AccountState> SignInAsync(string email, string password, bool remember) =>
        ToState(await Call(() => inner.SignInAsync(email, password, remember)).ConfigureAwait(false));

    public async Task<AccountState?> RestoreAsync()
    {
        // 续期失败属于正常路径（存档过期），私有库已内部消化并返回 null
        var session = await Call(() => inner.RestoreAsync()).ConfigureAwait(false);
        return session is null ? null : ToState(session);
    }

    public Task SignOutAsync() => Call(() => inner.SignOutAsync());

    public async Task<AccountProfileInfo> GetProfileAsync()
    {
        var profile = await Call(() => inner.GetProfileAsync()).ConfigureAwait(false);
        return new AccountProfileInfo(
            profile.UserId, profile.Email, profile.DisplayName,
            profile.Country, profile.Language, profile.CreatedAt);
    }

    public async Task<IReadOnlyList<PlatformBinding>> GetBindingsAsync()
    {
        var bindings = await Call(() => inner.GetConnectionsAsync()).ConfigureAwait(false);
        return bindings.Select(b => new PlatformBinding(b.Platform, b.UserId, b.Linked)).ToArray();
    }

    public Task BindAsync(string platform, PlatformTicket ticket)
    {
        ArgumentNullException.ThrowIfNull(ticket);

        return platform switch
        {
            AccountPlatforms.Steam => Call(() => inner.BindSteamAsync(
                ticket.AppId ?? 0, ticket.Ticket ?? string.Empty)),
            AccountPlatforms.Epic => Call(() => inner.BindEpicAsync(ticket.IdToken ?? string.Empty)),
            AccountPlatforms.Xbox => Call(() => inner.BindXboxAsync(
                ticket.XstsToken ?? string.Empty, ticket.XstsSignature ?? string.Empty)),
            _ => throw new AccountFailureException(IpcErrorCodes.INVALID_PARAMS, $"未知平台：{platform}"),
        };
    }

    public Task UnbindAsync(string platform) => Call(() => inner.UnbindAsync(platform));

    public Task RegisterAsync(RegistrationForm form) =>
        Call(() => inner.RegisterAsync(new RegisterRequest(
            form.Email, form.Password, form.Country, form.DateOfBirth,
            form.MarketingPermission, form.LoyaltyProgram, form.PartnerAdvertising)));

    public Task<bool> GetNewsletterAsync() => Call(() => inner.GetNewsletterAsync());

    public Task SetNewsletterAsync(bool subscribed) => Call(() => inner.SetNewsletterAsync(subscribed));

    public async Task<EulaInfo> GetEulaAsync()
    {
        var eula = await Call(() => inner.GetEulaAsync()).ConfigureAwait(false);
        return new EulaInfo(eula.Title, eula.Version, eula.Body, eula.Url);
    }

    public void Dispose() => inner.Dispose();

    private AccountState ToState(AccountSession? session)
    {
        var remembered = inner.HasRememberedSession;
        var email = inner.RememberedEmail;

        return session is null
            ? new AccountState(false, null, null, null, null, remembered, email)
            : new AccountState(
                true, session.UserId, session.TrustLevel, session.ExpiresAt, session.Provider, remembered, email);
    }

    /// <summary>把私有库的错误分类翻译成 IPC 稳定错误码。</summary>
    private static async Task Call(Func<Task> action)
    {
        try
        {
            await action().ConfigureAwait(false);
        }
        catch (AccountException ex)
        {
            throw Translate(ex);
        }
    }

    private static async Task<T> Call<T>(Func<Task<T>> action)
    {
        try
        {
            return await action().ConfigureAwait(false);
        }
        catch (AccountException ex)
        {
            throw Translate(ex);
        }
    }

    private static AccountFailureException Translate(AccountException ex) => new(
        ex.Code switch
        {
            AccountErrorCode.InvalidCredentials => IpcErrorCodes.ACCOUNT_INVALID_CREDENTIALS,
            AccountErrorCode.SessionExpired => IpcErrorCodes.ACCOUNT_SESSION_EXPIRED,
            AccountErrorCode.Network => IpcErrorCodes.ACCOUNT_NETWORK,
            AccountErrorCode.StorageFailure => IpcErrorCodes.ACCOUNT_STORAGE,
            AccountErrorCode.Unsupported => IpcErrorCodes.ACCOUNT_UNSUPPORTED,
            AccountErrorCode.VerificationRequired => IpcErrorCodes.ACCOUNT_VERIFICATION_REQUIRED,
            AccountErrorCode.InvalidParameter => IpcErrorCodes.INVALID_PARAMS,
            _ => IpcErrorCodes.ACCOUNT_SERVER,
        },
        ex.Message);
}
