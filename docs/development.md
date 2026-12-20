# 开发文档

本文是项目结构、架构边界与行为契约的权威说明。面向仓库开发者；用户侧的安装与构建看 `README.md`。
变更工作流、代码风格、注释规范见根 `AGENTS.md`；分阶段实施步骤见 `docs/plugin-system-plan.md`。

## 架构与边界

宿主是单 crate（`src-tauri/`）。分层自上而下：

| 层 | 目录 | 职责 |
|---|---|---|
| 入口 | `src/main.rs`、`src/lib.rs` | `main.rs` 调 `lib::run()`；`lib.rs` 装配 Builder、插件、托管状态、command 注册表、初始状态 |
| 命令 | `src/commands/` | 前端唯一调用面，Tauri command 按业务域分文件；外观归一化守卫在 `normalize.rs` |
| 领域 | `src/domain/` | 业务状态与操作，按业务域分文件；库状态权威在 `domain/library.rs` 的 `Library`（`Mutex` 保护） |
| 基础设施 | `src/bus/`、`src/logging/`、`src/plugins/`、`src/second_instance.rs` | 事件总线、日志、WASM 插件运行时、单实例与外部打开队列 |
| 数据形状 | `src/models.rs` | serde camelCase 结构，被各层共享 |

依赖方向单向向下：`commands/` → `domain/` → `bus/` `logging/`；`bus/` 通过 `bridge.rs` 把事件推给前端，`plugins/` 经 `bus/` 订阅与发布事件并经 `logging/` 写日志。领域服务改状态后调用 `bus::publish`，总线先在锁内取订阅者快照、锁外分发到 Rust 订阅者（含插件订阅者），再推给前端。前端只做布局与渲染，经 command 拉取初始数据、经事件订阅刷新。

账户边界：协议、数据形状、`account.*` 处理器与业务错误码都在私有子模块仓 `MeetStar-Launcher.Accounts/`（Rust 侧 `bridge-rust/`）。主仓只保留 `commands/account.rs` 的方法名全量表与 `account_invoke` 装配位，受 `accounts` feature 门保护。子模块缺席时 `cargo build --no-default-features` 照常构建，`account_invoke` 返回 `ACCOUNT_UNAVAILABLE`，界面按「账户模块不可用」降级。宿主认识方法名用于路由，业务语义留在子模块桥接 crate。

下载器边界：异步分段下载内核在子模块仓 `MeetStar-Launcher.Downloader/`（顶层 `Cargo.toml` + `src/*.rs`）。主仓只保留 `commands/downloader.rs` 的 `downloader_invoke` 装配位与 `src-tauri/downloader-bridge/` 装配壳（path 依赖），受 `downloader` feature 门（默认开启）保护。子模块缺席时 `cargo build --no-default-features` 照常构建，`downloader_invoke` 返回 `DOWNLOADER_UNAVAILABLE`，界面按「下载器不可用」降级。下载器事件经装配壳的 `AppHandle::emit` 直发，载荷是 camelCase 业务对象，不经 `bus/` 的 `Event` 包装。

平台边界：仅 Windows 与 macOS。`domain/config.rs`、`domain/steam.rs`、`commands/appearance.rs` 的其他目标直接 `compile_error!`。用户输入视为不可信，路径与参数在进入领域服务前校验绝对路径、存在性与上限。

外观边界：`Library.appearance` 是外观唯一权威，`commands/normalize.rs` 是写入唯一归一化入口，持久化到 `appearance.json`。前端经 `get_appearance` / `save_appearance` 与 `appearance.changed` 订阅取得外观，不另建设置语义缓存。

## 仓库结构

```
MeetStar-Launcher/
├─ README.md                        用户侧入口：安装、构建、发布、配置存储
├─ CHANGELOG.md                     版本变更记录
├─ AGENTS.md                        项目规范与协作约束
├─ docs/                            开发文档，索引 docs/README.md
├─ scripts/                         封面烘焙、图标、文案辅助、示例插件与验证脚本
│  ├─ build-example-plugin.mjs      生成示例 WASM 二进制与 .mslplugin 夹具
│  └─ example-plugin/               wasm32-wasip1 示例插件源码
├─ MeetStar-Launcher.Frontend/      WebView 前端（React 19 + radix-ui）
├─ MeetStar-Launcher.Accounts/      账户子模块（私有仓）
├─ MeetStar-Launcher.Downloader/    下载器子模块
└─ src-tauri/
   ├─ Cargo.toml
   ├─ tauri.conf.json
   ├─ build.rs
   ├─ account-bridge/               账户装配壳 crate（path 依赖）
   ├─ downloader-bridge/            下载器装配壳 crate（path 依赖）
   ├─ capabilities/default.json     主窗口权限清单
   ├─ covers/                       脚本生成的封面资源（rust-embed 嵌入）
   ├─ tests/fixtures/               sample.mslplugin 插件端到端夹具
   └─ src/
      ├─ main.rs                    入口
      ├─ lib.rs                     装配
      ├─ models.rs                  数据形状
      ├─ commands/                  命令层（目录=技术层，文件=业务域）
      │  ├─ mod.rs
      │  ├─ app.rs                   list_apps / save_app / remove_app / scan_games / launch_app / app_version
      │  ├─ appearance.rs            get_appearance / save_appearance / toggle_theme / set_locale / set_selected_game / record_launch / config_path / open_config_folder
      │  ├─ media.rs                 artwork_get / cover_get / avatar_resolve / image_read
      │  ├─ dialogs.rs               dialog_pick_executable / dialog_pick_folder / dialog_pick_image / dialog_pick_wallpaper / dialog_pick_plugin
      │  ├─ modules.rs               modules_list
      │  ├─ account.rs               account_invoke 装配位 + ACCOUNT_METHODS 表
      │  ├─ downloader.rs            downloader_invoke 装配位 + DOWNLOAD_METHODS 表
      │  ├─ logs.rs                  log_read
      │  ├─ plugins.rs               plugin_install_prepare / plugin_install_confirm / plugin_install_reject / plugin_list / plugin_uninstall / plugin_invoke
      │  └─ normalize.rs             外观归一化守卫与单测
      ├─ domain/                     领域服务（目录=技术层，文件=业务域）
      │  ├─ mod.rs
      │  ├─ library.rs               库状态权威
      │  ├─ config.rs                配置持久化
      │  ├─ launcher.rs              进程启动
      │  ├─ detection.rs             Paradox 探测
      │  ├─ steam.rs                 Steam 库读取
      │  ├─ covers.rs                封面
      │  ├─ artwork.rs               hero 图
      │  ├─ avatar.rs                头像
      │  └─ dialogs.rs               原生对话框
      ├─ bus/                        事件总线
      │  ├─ mod.rs                   EventBus + publish + 单测
      │  ├─ event.rs                 Event 类型与主题常量
      │  ├─ subscriber.rs            Subscriber trait 与注册表
      │  └─ bridge.rs                前端 emit 桥接
      ├─ logging/                    日志
      │  ├─ mod.rs                   初始化、宏、flush、单测
      │  ├─ appender.rs              落盘与轮转
      │  └─ bridge.rs                log crate 全局 backend
      └─ plugins/                    WASM 插件系统
         ├─ mod.rs                   预览与已安装形状
         ├─ service.rs               两段式安装编排与稳定错误码
         ├─ manifest.rs              清单解析与校验
         ├─ package.rs               .mslplugin 容器解包
         ├─ permission.rs            权限常量、授权表、判定
         ├─ dependency.rs            semver 区间、DAG 拓扑序、环与冲突检测
         ├─ registry.rs              已安装插件与授权表持久化
         ├─ fs_path.rs               文件访问请求的路径解析
         ├─ fs_access.rs             私有目录外读写的授权判定
         ├─ session.rs               WASM 调用会话：宿主上下文与 WASI 状态
         ├─ runtime.rs               WASI linker、宿主函数结果回传与 epoch 中断
         ├─ host_functions.rs        受控宿主能力（联网、粘贴板、文件、总线、日志）
         └─ subscription.rs          插件总线订阅者与 on_event 分发
   └─ second_instance.rs          单实例接管、外部打开插件包的路径队列
```

前端目录职责：`src/api/` IPC 桥接与数据获取；`src/components/` 业务视图；`src/components/ui/` 跨视图公共组件；`src/i18n/` 语言包；`src/styles/` 样式；`src/motion.ts` 动效。结构与文件的同步义务见 `AGENTS.md` 第 5 节。

## 配置存储

数据目录：Windows 为 `%LOCALAPPDATA%\MeetStar-Launcher\`，macOS 为 `~/Library/Application Support/MeetStar-Launcher/`。

| 文件 | 内容 |
|---|---|
| `config.json` | 应用列表 `LauncherApp[]`，字段 camelCase：`name`、`executablePath`、`arguments?`、`workingDirectory?`、`iconPath?`；首次运行自动创建空数组 |
| `appearance.json` | `AppearanceSettings`：主题、材质、表面、强调色、背景档位与浓度、模糊、壁纸路径、首页文案、启动时扫描开关、语言、选中游戏、侧栏状态、启动记录（≤40 条）；新增字段带 `#[serde(default)]` |
| `plugins.json` | 已安装插件与授权表：`{ installed: [{ id, name, version, grantedPermissions }], grants: [{ pluginId, permissions }] }` |
| `appearance.json` 的 `logLevel` | 日志落盘阈值 `"debug"` / `"info"` / `"warn"` / `"error"`，默认 `"info"`；低于阈值的行既不落盘也不推 `log.written`，保存后立即生效 |
| `logs/host.log` | 运行日志，格式 `时间 [级别] [标签] 消息`；超 5 MiB 轮转为 `logs/host.<时间戳>.log`，保留最近 10 份 |
| `plugins/{id}/` | 插件私有目录，含 `manifest.json`、`plugin.wasm`（入口）与可选 `assets/` |
| `downloads/` | 下载任务数据：`<taskId>.part`（部分文件）与 `<taskId>.meta.json`（断点元数据）；完成时同盘原子改名到目标路径 |

`config.json` / `appearance.json` 解析失败按「首次缺文件」回落默认值，损坏数据不阻止启动；`plugins.json` 缺文件按空表处理。保存失败向上抛错。

## 契约

### command 名

Tauri `generate_handler!` 显式登记，登记点唯一，位于 `src/lib.rs`。

- 应用：`list_apps`、`save_app`、`remove_app`、`scan_games`、`launch_app`、`app_version`
- 外观与配置：`get_appearance`、`save_appearance`、`toggle_theme`、`set_locale`、`set_selected_game`、`record_launch`、`config_path`、`open_config_folder`
- 资源：`artwork_get`、`cover_get`、`avatar_resolve`、`image_read`
- 对话框：`dialog_pick_executable`、`dialog_pick_folder`、`dialog_pick_image`、`dialog_pick_wallpaper`、`dialog_pick_plugin`
- 模块与账户：`modules_list`、`account_invoke`
- 下载器：`downloader_invoke`
- 日志：`log_list`、`log_read`
- 插件：`plugin_install_prepare`、`plugin_install_confirm`、`plugin_install_reject`、`plugin_list`、`plugin_uninstall`、`plugin_invoke`、`plugin_take_pending_path`、`plugin_take_complete`

`plugin_take_pending_path` 与 `plugin_take_complete` 是「外部打开插件包」的交接对：前者返回待处理路径的**全量快照而不清空**，前端逐条处理完调后者回执，宿主核对一致才移除。取出即清空会在界面尚未就绪时丢路径；只推事件不清理会重复安装同一个包。

`account_invoke` 的 `method` 参数不带 `account.` 前缀；方法名全集在 `commands/account.rs` 的 `ACCOUNT_METHODS`。前端订阅走 `@tauri-apps/api/event` 的 `listen`，宿主不设 `bus_subscribe` / `bus_unsubscribe` command。

`downloader_invoke` 的 `method` 参数为裸方法名；方法名全集在 `commands/downloader.rs` 的 `DOWNLOAD_METHODS`，子模块分发表在 `MeetStar-Launcher.Downloader/src/api.rs` 的 `METHODS`。

### 事件名

领域服务 `bus::publish`，`bus/bridge.rs` 用 `AppHandle::emit` 推给前端；前端用 `@tauri-apps/api/event` 的 `listen` 订阅。Tauri 事件载荷是 `Event { topic, source, payload }`，真实业务数据在 `payload.payload`；`source` 为 `host` 或 `plugin`，前端按此区分宿主事件与插件发布的事件。

**主题名与 Tauri 传输名分两层**：契约里的主题是点分名（`apps.changed`），Tauri 的 `emit` 只接受字母数字与 `-` `/` `:` `_`，带点的名字被 `EventName::new` 直接拒绝（`IllegalEventName`）。宿主 `bus/bridge.rs::wire_name` 与前端 `api/bus.ts::wireName` 都把点换成连字符，两侧规则一致；事件名大小写敏感，直发事件（如 `plugin-open-requested`）的常量必须与订阅侧一字不差。

| 事件名 | 载荷 | 发布方 |
|---|---|---|
| `apps.changed` | `GameItem[]` | `domain/library.rs` 库变更后 |
| `appearance.changed` | `AppearanceSettings` | `domain/library.rs` 外观写入后 |
| `plugin.installed` | `{ id, version }` | `plugins/service.rs` 安装确认后 |
| `plugin.uninstalled` | `{ id }` | `plugins/service.rs` 卸载后 |
| `plugin.failed` | `{ id, code, detail? }` | `plugins/host_functions.rs` 越权调用、`plugins/subscription.rs` 的 `on_event` 执行失败、`plugins/service.rs` 的 `on_load` 失败 |
| `log.written` | `{ level, tag, message }` | `logging/mod.rs` |
| `plugin-open-requested` | `{ paths: string[] }` | `second_instance.rs`：第二个实例转交 argv、macOS `RunEvent::Opened`、冷启动 argv 三处 |
| `downloader.progress` | `ProgressEvent`（camelCase：`taskId`、`downloadedBytes`、`totalBytes`、`speedBps`、`percent`、`state`） | `downloader-bridge` 转发子模块进度事件 |
| `downloader.state` | `StateEvent`（camelCase：`taskId`、`state`、`reason`） | `downloader-bridge` 转发子模块状态事件 |
| `downloader.completed` | `CompletedEvent`（camelCase：`taskId`、`targetPath`、`totalBytes`、`sha256`） | `downloader-bridge` 转发子模块完成事件 |
| `downloader.failed` | `FailedEvent`（camelCase：`taskId`、`code`、`message`） | `downloader-bridge` 转发子模块失败事件 |

`apps.changed` / `appearance.changed` 是既有契约，名称保持不变。

下载器事件由 `downloader-bridge` 经 `AppHandle::emit` 转发子模块事件，载荷是 camelCase 业务对象。

### 错误码前缀

command 返回带稳定码前缀的错误串，前端按码分支，不依赖文案。

| 前缀 | 含义 |
|---|---|
| `APP_NOT_FOUND:` | 应用名不在库里 |
| `EXECUTABLE_NOT_FOUND:` | 可执行文件缺失或启动失败 |
| `ACCOUNT_UNAVAILABLE` | 当前构建未包含账户模块 |
| `METHOD_NOT_FOUND` | 未知账户方法 |
| `PLUGIN_PACKAGE_INVALID` | `.mslplugin` 容器结构不合法 |
| `PLUGIN_MANIFEST_INVALID` | 清单字段缺失或非法 |
| `PLUGIN_ALREADY_INSTALLED` | 同 id 同版本已安装 |
| `PLUGIN_NOT_FOUND` | 插件未安装 |
| `PLUGIN_USER_REJECTED` | 用户在安装对话框点拒绝 |
| `PLUGIN_PERMISSION_DENIED` | 运行时调用超出授权表 |
| `PLUGIN_DEPENDENCY_MISSING` | 必选依赖缺失 |
| `PLUGIN_DEPENDENCY_CONFLICT` | 依赖版本区间无交集 |
| `PLUGIN_DEPENDENCY_CYCLE` | 依赖图成环 |
| `PLUGIN_LAUNCHER_VERSION` | 插件要求的宿主版本高于当前版本 |
| `PLUGIN_WASM_FAILED` | WASM 实例化或导出调用失败 |
| `LOG_READ_DENIED` | 日志读取路径越出 `logs/` 目录 |
| `DOWNLOADER_UNAVAILABLE` | 当前构建未包含下载器模块 |
| `DOWNLOADER_INVALID_URL` | 下载 URL 格式非法 |
| `DOWNLOADER_INVALID_PATH` | 目标路径缺失或越界 |
| `DOWNLOADER_INVALID_PARAMS` | 参数缺失或取值非法 |
| `DOWNLOADER_NETWORK` | 网络请求或连接超时失败 |
| `DOWNLOADER_SERVER` | 服务端返回错误状态 |
| `DOWNLOADER_IO` | 下载文件读写失败 |
| `DOWNLOADER_TASK_NOT_FOUND` | 任务 id 不存在 |
| `DOWNLOADER_TARGET_EXISTS` | 目标文件已存在 |
| `DOWNLOADER_CHECKSUM_MISMATCH` | 校验值与文件内容不匹配 |
| `DOWNLOADER_CANCELLED` | 任务被取消 |
| `DOWNLOADER_INTERNAL` | 下载器内部错误 |

前端按码分支常量在 `MeetStar-Launcher.Frontend/src/api/ipc.ts` 的 `IpcErrorCode`。

### 权限项

按 `资源:动作` 命名：`network:fetch`、`clipboard:read`、`filesystem:read`、`filesystem:write`、`bus:subscribe`、`bus:publish`、`log:write`。`wasm:execute` 为加载即隐含的能力，不列入用户授予清单。

文件访问的路径语义：相对路径按插件私有目录解析，读写默认放行；相对路径中的 `..` 越出私有目录基准时拒绝。绝对路径指向私有目录之外，需已授予对应的 `filesystem:read` / `filesystem:write`，且路径规范化后落在用户数据目录（对外根）内，越出该根或带越界 `..` 时返回 `PLUGIN_PERMISSION_DENIED`。包解包仍用 `permission::normalize_within` 防 zip slip。

### `.mslplugin` 容器格式

zip 容器，扩展名 `.mslplugin`，根目录固定 `manifest.json` + 入口 WASM（文件名取清单的 `entry.wasm`）+ 可选 `assets/`。根目录的 `plugin.wasm` 是默认入口名；清单写别的名字时按清单解包，安装后统一落盘为私有目录的 `plugin.wasm`，`assets/` 等附带文件原样复制。清单含 `id`（反向域名）、`name`、`version`、`minLauncherVersion`、`entry.wasm`、`permissions`（取权限白名单）、`dependencies`（`{ id, version, optional }`）、`subscribes`（事件主题白名单）。WASM 是 `wasm32-wasip1` 核心模块，导出 `on_load`、`on_event`、`on_command`，返回 0 表示成功；示例源码在 `scripts/example-plugin/`，用 `node scripts/build-example-plugin.mjs` 生成二进制与测试夹具。

安装走两段式：prepare 解包校验并返回权限、订阅主题与依赖解析结果，用户在对话框逐项同意后 confirm 落盘；缺失必选依赖写进 `missingRequired` 由对话框展示，confirm 阶段返回 `PLUGIN_DEPENDENCY_MISSING` 阻断。confirm 后按 `subscribes` 与 `bus:subscribe` 授权注册总线订阅者，事件到达时调用 `on_event`，卸载时按订阅者标识摘除。

运行时在 `runtime.rs` 用 `wasmtime_wasi::preview1::add_to_linker_sync` 注册 `wasi_snapshot_preview1`，同时注册 6 个 `host_*` 函数。宿主函数把结果 JSON 写回插件线性内存的参数区，并作为 `plugin_invoke` 的 `hostResult` 返回前端。联网走 reqwest 同步客户端（10 秒超时、1 MiB 响应上限），读取粘贴板走 arboard；两者都先过授权表，单测用可替换的 `HostBackend` 桩隔离系统能力。

## 构建与验证

在 `MeetStar-Launcher.Frontend/` 运行 `pnpm dev:desktop` 启动桌面开发版，`pnpm dev` 只启动浏览器前端。桌面命令从 5173 起逐个检查 IPv4 和 IPv6 回环地址，并把 Vite 的实际监听地址传给 Tauri。直接执行 `cargo tauri dev` 使用 `tauri.conf.json` 中固定的 5173 端口。

宿主三条必跑命令见 `AGENTS.md` 第 8 节。前端命令见 `MeetStar-Launcher.Frontend/package.json` 的 `scripts`。新增错误码、command 名、事件名、配置字段时，同一变更内更新本文对应章节与 `README.md`。

发布构建走 `cargo tauri build`（或等价的 `cargo build --release --features tauri/custom-protocol`）。`tauri` 的 `custom-protocol` feature 决定资源是否嵌入二进制：不带它时 `cargo build --release` 仍按 dev 模式启动，WebView 指向 `devUrl`（`localhost:5173`），没有前端资源、也不受 `frontendDist` 影响。`src-tauri/Cargo.toml` 的依赖声明不带这个 feature，由构建命令补上。
