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
| `modules.list` | — | `string[]`（已装配的可选模块标识） | — |
| `apps.load` | — | `LauncherApp[]` | `CONFIG_IO` |
| `apps.save` | `LauncherApp[]` | — | `INVALID_PARAMS`、`CONFIG_IO` |
| `apps.detectParadox` | — | `LauncherApp[]`（已安装的 P 社游戏候选，**不入库**；收录与否由前端/用户决定） | — |
| `app.launch` | `string`（应用名） | — | `APP_NOT_FOUND`、`EXECUTABLE_NOT_FOUND` |
| `app.version` | `{ executablePath: string }` | `string \| null`（`launcher-settings.json` 的原始版本串，缺失为 null） | `INVALID_PARAMS` |
| `artwork.get` | `{ executablePath: string, locale?: string }` | `string \| null`（`data:image/...;base64,...`，找不到为 null） | `INVALID_PARAMS` |
| `config.openFolder` | — | — | `INTERNAL` |
| `config.getPath` | — | `string`（配置文件绝对路径） | — |
| `dialog.pickExecutable` | — | `string \| null`（取消返回 null） | — |
| `dialog.pickFolder` | — | `string \| null` | — |
| `dialog.pickImage` | — | `string \| null` | — |
| `window.minimize` | — | — | — |
| `window.toggleMaximize` | — | `string`：`"maximized"` \| `"normal"` | — |
| `window.close` | — | — | — |

### app.launch

Steam 库内且未配置 `arguments` 的游戏通过 `steam://rungameid/<AppId>` 启动：Steam 未运行时
由协议唤起 Steam，登录、DLC 与 overlay 交给 Steam 处理。带 `arguments` 的条目、以及不在任何
Steam 库清单中的条目，仍直接启动 `executablePath`。

### app.version

读取可执行文件同目录下 `launcher-settings.json` 的 `rawVersion`，缺失时回退 `version`，
把原始版本串交给前端显示。文件不存在、字段为空或 JSON 损坏时返回 `null`。只读该固定文件，
不扫描版本库、注册表或游戏目录中的其他文件。

### artwork.get

从**本机 Steam 库缓存**读取横版库背景图（`appcache\librarycache\<AppId>\library_hero*.jpg`），
供首页在选中游戏时铺底。不访问网络，也不读取游戏安装目录内的图片。

- `executablePath` 必须是绝对路径；宿主按 Steam manifest 的 `installdir` 反查 AppId，
  路径不在任何已安装 Steam 游戏目录下时返回 `null`
- `locale` 只影响语言变体：`zh-CN` 优先 `library_hero_schinese.jpg`，其余优先 `library_hero.jpg`；
  首选文件缺失时回退到另一变体
- 单张图片上限 8 MiB；读取失败、文件缺失或版本没有库背景图时返回 `null`，由前端回退到封面
- 返回值是完整 data URL，前端自行缓存；宿主不落盘、不改配置

## 可选模块

内核之外的能力（目前为账户）以**可选模块**形式接入：模块在宿主启动时把自己的
「方法名 → 处理器」表注册进分发器，并出现在 `modules.list` 中。宿主不认识这些方法的语义。

- 模块方法表为空时（子模块未检出）`modules.list` 不含该模块标识，对应方法**不存在**
  （调用会得到 `METHOD_NOT_FOUND`）
- 因此前端必须先查 `modules.list`，再决定是否渲染该模块的界面或发起其调用
- 模块的业务错误通过异常的 `Data["ipc.code"]` 传给宿主，宿主按其值作为响应错误码；
  这样宿主与模块之间不需要共享异常类型

## 账户（account.*）

**账户的全部实现位于私有子模块 `MeetStar-Launcher.Accounts/`（见 `.gitmodules`），本仓库不持有任何账户逻辑**
——协议、会话、参数解析、数据形状与错误码都在子模块内。此处仅记录对前端可见的接口。

- 模块标识：`accounts`
- 子模块未检出时（普通克隆、无凭据的 CI）该模块缺席：`modules.list` 不含 `accounts`，
  `account.*` 均不存在，前端据此展示「账户功能不可用」而不是报错
- 会话 token 不下发到渲染层：`AccountState` 只含展示字段


| 方法 | params | result | 错误码 |
|---|---|---|---|
| `account.state` | — | `AccountState` | — |
| `account.signIn` | `{ email, password, remember }` | `AccountState` | `ACCOUNT_UNAVAILABLE`、`ACCOUNT_INVALID_CREDENTIALS`、`ACCOUNT_NETWORK`、`ACCOUNT_STORAGE`、`ACCOUNT_SERVER`、`INVALID_PARAMS` |
| `account.restore` | — | `AccountState \| null` | `ACCOUNT_NETWORK`、`ACCOUNT_SERVER` |
| `account.signOut` | — | — | `ACCOUNT_STORAGE` |
| `account.profile` | — | `AccountProfileInfo` | `ACCOUNT_SESSION_EXPIRED`、`ACCOUNT_NETWORK`、`ACCOUNT_SERVER` |
| `account.bindings` | — | `PlatformBinding[]` | `ACCOUNT_SESSION_EXPIRED`、`ACCOUNT_NETWORK`、`ACCOUNT_SERVER` |
| `account.platforms` | — | `PlatformStatus[]`（`{ platform, ready, reason? }`） | — |
| `account.bind` | `{ platform, appId?, ticket?, idToken?, xstsToken?, xstsSignature? }` | — | `ACCOUNT_UNSUPPORTED`、`ACCOUNT_SESSION_EXPIRED`、`INVALID_PARAMS`、`ACCOUNT_SERVER` |
| `account.unbind` | `{ platform }` | — | 同上 |
| `account.register` | `{ email, password, country, dateOfBirth, marketingPermission?, loyaltyProgram?, partnerAdvertising? }` | — | `INVALID_PARAMS`、`ACCOUNT_NETWORK`、`ACCOUNT_SERVER` |
| `account.newsletter.get` | — | `boolean` | `ACCOUNT_SESSION_EXPIRED`、`ACCOUNT_SERVER` |
| `account.newsletter.set` | `{ subscribed }` | — | `ACCOUNT_SESSION_EXPIRED`、`INVALID_PARAMS`、`ACCOUNT_SERVER` |
| `account.eula` | — | `EulaInfo` | `ACCOUNT_NETWORK`、`ACCOUNT_SERVER` |
| `account.steam.games` | — | `SteamGameInfo[]`（`{ appId, name, installDir }`） | — |
| `account.epic.begin` | — | `EpicDeviceCodeInfo`（`{ userCode, verificationUri, verificationUriComplete, expiresIn }`） | `ACCOUNT_SESSION_EXPIRED`、`ACCOUNT_SERVER`、`ACCOUNT_NETWORK` |
| `account.epic.status` | — | `EpicAuthStatusInfo`（`{ state: idle\|pending\|succeeded\|failed, message? }`） | — |
| `account.epic.open` | — | — | — |
| `account.epic.cancel` | — | — | — |

- `platform` 取 `steam` \| `epic`，小写（`xbox` 已移除：XSTS 令牌需微软 GDK 的 MSIX 包身份，普通桌面进程取不到）
- `dateOfBirth` 为 `yyyy-MM-dd`
- 绑定票据由平台上下文提供：
  - **Steam**：缺票据时模块自行在本机 Steamworks 取票，`appId` 解析顺序为参数 → `MEETSTAR_STEAM_APPID` →
    `steam_appid.txt` → 本机 Steam 库里最近更新的 Paradox 游戏。库里有多款时用 `account.steam.games`
    让用户选，选中的 `appId` 随 `account.bind` 传回。原生库随启动器分发（单文件版内嵌自解压），不依赖官方启动器。
  - **Epic**：走设备码授权，`account.epic.begin` 拿短码、用户浏览器登录、后台轮询到 id_token 后自动绑定；
    用 `account.epic.status` 轮询结果，`failed` 时停止并展示 `message`。也可用 `account.bind` 直传 `idToken`。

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

`EulaInfo`：`title`、`version`、`body`、`url`。`body` 是 Markdown 文本（标题、段落、两种列表、行内链接），前端按块渲染；Paradox 载荷里的 `title` 是文档 slug，`title`、`version` 为 null 时界面用固定文案「用户协议」，可读标题在正文一级标题里。

`SteamGameInfo`：`appId`（int）、`name`、`installDir`。

`EpicDeviceCodeInfo`：`userCode`（展示给用户的短码）、`verificationUri`、`verificationUriComplete`、`expiresIn`（秒）。

`EpicAuthStatusInfo`：`state`（`idle` / `pending` / `succeeded` / `failed`）、`message`（失败原因，其余为 null）。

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
| `ACCOUNT_UNAVAILABLE` | 账户模块存在但当前不可用 |
| `ACCOUNT_INVALID_CREDENTIALS` | 邮箱或密码不正确 |
| `ACCOUNT_SESSION_EXPIRED` | 未登录，或会话已失效需重新登录 |
| `ACCOUNT_NETWORK` | 网络不可达、超时 |
| `ACCOUNT_SERVER` | 账户服务端错误或限流 |
| `ACCOUNT_STORAGE` | 本地登录状态读写失败 |
| `ACCOUNT_UNSUPPORTED` | 当前形态不支持（如缺平台票据） |
| `ACCOUNT_VERIFICATION_REQUIRED` | 服务端要求额外验证（2FA / 邮箱确认） |

> `ACCOUNT_*` 由账户模块产生并定义（子模块内 `AccountIpcCodes`），宿主只做透传。
> 模块整体缺席时不会有任何账户错误码：前端经 `modules.list` 判定后不发起调用。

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
