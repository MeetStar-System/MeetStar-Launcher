# Launcher IPC Contract (v2)

C# 宿主与 Vue 前端之间的通信契约。**修改任何方法签名、错误码、消息结构必须先更新本文件，再同步两侧实现。**

- C# 侧实现：`MeetStar-Launcher.Backend/Ipc/IpcDispatcher.cs`
- TS 侧封装：`MeetStar-Launcher.Frontend/src/api/ipc.ts`（通道）+ `MeetStar-Launcher.Frontend/src/api/bridge.ts`（类型化 API）

## 设计原则

- IPC 输入视为不可信：进入业务层前校验类型、必要范围与结构
- 业务失败由 Services 抛出，IPC 层转换为稳定错误码，服务层不直接拼装前端协议
- 前端按 `error.code` 匹配分支，不依赖 `error.message` 文本

## 通道

WebView2 `PostWebMessage` 消息协议（v1 的 `AddHostObjectToScript` 通道已移除）：

```
前端  window.chrome.webview.postMessage({ id: number, method: string, params?: any })
宿主  postMessage({ id, ok: true, result: any } | { id, ok: false, error: { code, message } })
```

- `id` 由前端递增分配，宿主原样带回用于关联
- 无法关联 `id` 或非 JSON 的消息宿主不回复
- `params` 为任意 JSON 值，各方法的结构见下表

## 方法（v2）

| 方法 | params | result | 错误码 |
|---|---|---|---|
| `apps.load` | — | `LauncherApp[]` | `CONFIG_IO` |
| `apps.save` | `LauncherApp[]` | — | `INVALID_PARAMS`、`CONFIG_IO` |
| `app.launch` | `string`（应用名） | — | `APP_NOT_FOUND`、`EXECUTABLE_NOT_FOUND` |
| `config.openFolder` | — | — | `INTERNAL` |
| `config.getPath` | — | `string`（配置文件绝对路径） | — |
| `dialog.pickExecutable` | — | `string \| null`（取消返回 null） | — |
| `dialog.pickFolder` | — | `string \| null` | — |
| `dialog.pickImage` | — | `string \| null` | — |
| `window.minimize` | — | — | — |
| `window.toggleMaximize` | — | `string`：`"maximized"` \| `"normal"` | — |
| `window.close` | — | — | — |

## 账户（account.*，v2 增量）

账户协议细节不在本仓库：`IAccountService` 的实现来自私有工程，公开仓只依赖
`MeetStar-Launcher.Backend/Accounts/AccountContracts.cs` 中的接口与数据形状。
未注入私有工程时（普通克隆、CI）所有写操作返回 `ACCOUNT_UNAVAILABLE`，
`account.state` 仍返回未登录状态，便于界面正常渲染。

会话 token 不下发到渲染层：`AccountState` 只含展示字段。

| 方法 | params | result | 错误码 |
|---|---|---|---|
| `account.state` | — | `AccountState` | — |
| `account.signIn` | `{ email, password, remember }` | `AccountState` | `ACCOUNT_UNAVAILABLE`、`ACCOUNT_INVALID_CREDENTIALS`、`ACCOUNT_NETWORK`、`ACCOUNT_STORAGE`、`ACCOUNT_SERVER`、`INVALID_PARAMS` |
| `account.restore` | — | `AccountState \| null` | `ACCOUNT_NETWORK`、`ACCOUNT_SERVER` |
| `account.signOut` | — | — | `ACCOUNT_STORAGE` |
| `account.profile` | — | `AccountProfileInfo` | `ACCOUNT_SESSION_EXPIRED`、`ACCOUNT_NETWORK`、`ACCOUNT_SERVER` |
| `account.bindings` | — | `PlatformBinding[]` | `ACCOUNT_SESSION_EXPIRED`、`ACCOUNT_NETWORK`、`ACCOUNT_SERVER` |
| `account.bind` | `{ platform, appId?, ticket?, idToken?, xstsToken?, xstsSignature? }` | — | `ACCOUNT_UNSUPPORTED`、`ACCOUNT_SESSION_EXPIRED`、`INVALID_PARAMS`、`ACCOUNT_SERVER` |
| `account.unbind` | `{ platform }` | — | 同上 |
| `account.register` | `{ email, password, country, dateOfBirth, marketingPermission?, loyaltyProgram?, partnerAdvertising? }` | — | `INVALID_PARAMS`、`ACCOUNT_NETWORK`、`ACCOUNT_SERVER` |
| `account.newsletter.get` | — | `boolean` | `ACCOUNT_SESSION_EXPIRED`、`ACCOUNT_SERVER` |
| `account.newsletter.set` | `{ subscribed }` | — | `ACCOUNT_SESSION_EXPIRED`、`INVALID_PARAMS`、`ACCOUNT_SERVER` |
| `account.eula` | — | `EulaInfo` | `ACCOUNT_NETWORK`、`ACCOUNT_SERVER` |

- `platform` 取 `steam` \| `epic` \| `xbox`，小写
- `dateOfBirth` 为 `yyyy-MM-dd`
- 绑定票据由平台上下文提供（Steamworks / EOS / 微软身份链），前端没有票据时不得发起 `account.bind`

### 账户数据模型

`AccountState`

| 字段 | 类型 | 说明 |
|---|---|---|
| `signedIn` | boolean | 是否已登录 |
| `userId` | string? | 账户 UUID |
| `trustLevel` | string? | 服务端信任级别名 |
| `expiresAt` | string? | 会话过期时刻（ISO 8601） |
| `provider` | string? | 会话来源：`password` / `renewal` |
| `remembered` | boolean | 本地是否存有可续期凭据 |
| `rememberedEmail` | string? | 记住的邮箱，用于表单回填 |

`AccountProfileInfo`：`userId`、`email`、`displayName`、`country`、`language`、`createdAt`（均可为 null）。

`PlatformBinding`：`platform`、`platformUserId`（未绑定时 null）、`linked`。

`EulaInfo`：`title`、`version`、`body`、`url`。

## 数据模型 `LauncherApp`

JSON 一律 **camelCase**（C# 侧 `JsonNamingPolicy.CamelCase` 保证）。

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `name` | string | ✅ | 显示名称，作为唯一键 |
| `executablePath` | string | ✅ | 可执行文件绝对路径 |
| `arguments` | string? | — | 启动参数 |
| `workingDirectory` | string? | — | 默认取可执行文件所在目录 |
| `iconPath` | string? | — | 图标路径 |

## 错误码

| 码 | 含义 |
|---|---|
| `INVALID_REQUEST` | 消息不是有效 JSON / 缺少 method |
| `INVALID_PARAMS` | params 结构不符合方法要求 |
| `METHOD_NOT_FOUND` | 方法未注册 |
| `APP_NOT_FOUND` | 应用名不存在于配置 |
| `EXECUTABLE_NOT_FOUND` | 可执行文件路径无效 |
| `CONFIG_IO` | 配置文件读写失败 |
| `INTERNAL` | 未分类内部错误 |
| `NOT_IN_WEBVIEW` | 前端侧：未运行在 WebView2 宿主中（浏览器预览） |
| `ACCOUNT_UNAVAILABLE` | 账户模块未编译进当前构建（未注入私有工程） |
| `ACCOUNT_INVALID_CREDENTIALS` | 邮箱或密码不正确 |
| `ACCOUNT_SESSION_EXPIRED` | 未登录，或会话已失效需重新登录 |
| `ACCOUNT_NETWORK` | 网络不可达、超时 |
| `ACCOUNT_SERVER` | 账户服务端错误或限流 |
| `ACCOUNT_STORAGE` | 本地登录状态读写失败 |
| `ACCOUNT_UNSUPPORTED` | 当前形态不支持（如缺平台票据） |
| `ACCOUNT_VERIFICATION_REQUIRED` | 服务端要求额外验证（2FA / 邮箱确认） |

## 配置存储

- 路径：`%LOCALAPPDATA%\MeetStar-Launcher\config.json`
- 格式：`LauncherApp[]` 的 JSON 数组，首次运行自动创建空数组

## 宿主环境约定

| 模式 | 页面来源 | DevTools |
|---|---|---|
| Debug | `http://localhost:5173/`（Vite 开发服务器，热更新） | 开 |
| Release | `https://app.local/`（前端以 `EmbeddedResource` 嵌入宿主程序集，启动时解压到 `%LOCALAPPDATA%\MeetStar-Launcher\frontend`，经 `SetVirtualHostNameToFolderMapping` 伺服） | 关 |

## 变更流程

1. 修改本文件中的方法/错误码表
2. 同步 `IpcDispatcher.cs` 与 `ipc.ts` / `bridge.ts`
3. 两侧提交；协议不兼容变化时标题标注新版本号
