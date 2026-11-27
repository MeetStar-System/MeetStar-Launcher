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
