# WASM 插件系统与总线化改造实施计划

本文记录已选定方案的可执行步骤。方案：C（单 crate 按职责分层，分两期）。插件文件类型：`.mslplugin`。
依据：`AGENTS.md` 第 1 节第 5 步「新增功能、结构性与跨模块变更必须落成文字供用户审阅」。
当前状态：两期已实施并补齐全部验收口径。宿主与前端入口、插件订阅者、私有目录外读写、`plugin.failed` 与 `EventSource::Plugin` 均已接入；WASI linker、宿主函数结果回传、联网与粘贴板真实能力、双击文件关联、`on_command` 调用入口、缺失必选依赖预览、跨插件依赖图、`entry.wasm` 与 `assets/`、示例插件工程也已落地。本文保留为实施顺序与测试计划的依据。

## 1. 目标与验收口径

| 目标 | 验收口径 |
|---|---|
| WASM 插件可安装、加载、订阅事件、调用受控宿主能力 | 夹具插件 `.mslplugin` 从安装到 `on_event` 全链路通过端到端单测 |
| 安装需用户同意，权限逐项授予 | 拒绝安装时磁盘无落盘记录；同意后授权表写入并可查询；越权调用返回稳定错误码 |
| 权限含联网、读取粘贴板、私有目录外的文件读写 | 四类权限各有判定单测，路径越界有拒绝用例 |
| 独立插件文件类型 `.mslplugin` | 容器格式、清单 schema、应用内打开入口均落成文字并实现 |
| 依赖解析 | 缺失、循环、版本冲突、可选依赖降级各有单测 |
| 核心转总线事件订阅 | 领域服务只 publish，前端与插件经订阅刷新；`apps.changed` / `appearance.changed` 保持事件名 |
| 按职责重构主仓文件结构 | `src-tauri/src/` 分技术层目录、文件名表业务域；`docs/development.md` 与 `AGENTS.md` 第 2 节同步 |
| 引入日志系统 | 级别、落盘、轮转、依赖库桥接、前端查看器齐备；`eprintln!` 与手写 `append_log` 收敛 |

范围界定：重构聚焦宿主 `src-tauri/src/`。前端按 `AGENTS.md` 第 5 节既有约定增量补目录与文件，现有组件、工具、语言包位置保持原样。账户子模块 `MeetStar-Launcher.Accounts/` 与其装配壳 `src-tauri/account-bridge/` 保持原样。

## 2. 目标目录结构

```
src-tauri/
├─ Cargo.toml
├─ tauri.conf.json
├─ account-bridge/                保持原样（path 依赖）
├─ covers/                        保持原样（脚本生成资源）
├─ tests/fixtures/                新增 sample.mslplugin 夹具
└─ src/
   ├─ main.rs                     入口：调用 lib::run()
   ├─ lib.rs                      装配：Builder / plugin / manage / invoke_handler / setup
   ├─ models.rs                   数据形状，被各层共享，保留顶层
   ├─ commands/                   命令层（技术层目录，文件名表业务域）
   │  ├─ mod.rs                   pub mod 清单
   │  ├─ app.rs                   list_apps / save_app / remove_app / scan_games / launch_app / app_version
   │  ├─ appearance.rs            get_appearance / save_appearance / toggle_theme / set_locale / set_selected_game / record_launch / config_path / open_config_folder
   │  ├─ media.rs                 artwork_get / cover_get / avatar_resolve / image_read
   │  ├─ dialogs.rs               dialog_pick_executable / dialog_pick_folder / dialog_pick_image / dialog_pick_wallpaper / dialog_pick_plugin
   │  ├─ modules.rs               modules_list
   │  ├─ account.rs               account_invoke 装配位 + ACCOUNT_METHODS 表（accounts feature 门）
   │  ├─ logs.rs                  log_read（第二期或第一期随查看器落地）
   │  ├─ plugins.rs               plugin_install_prepare / plugin_install_confirm / plugin_list / plugin_uninstall / plugin_invoke（第二期）
   │  └─ normalize.rs             外观归一化守卫（现 commands.rs:28-98），单测随迁
   ├─ domain/                     领域服务（技术层目录，文件名表业务域）
   │  ├─ mod.rs
   │  ├─ library.rs               库状态权威（现 library.rs）
   │  ├─ config.rs                配置持久化（现 config.rs）
   │  ├─ launcher.rs              进程启动（现 launcher.rs）
   │  ├─ detection.rs             Paradox 探测
   │  ├─ steam.rs                 Steam 库读取
   │  ├─ covers.rs                封面
   │  ├─ artwork.rs               hero 图
   │  ├─ avatar.rs                头像
   │  └─ dialogs.rs               原生对话框实现
   ├─ bus/                        事件总线
   │  ├─ mod.rs                   EventBus + publish + #[cfg(test)] 单测
   │  ├─ event.rs                 Event 类型与稳定主题常量
   │  ├─ subscriber.rs            Subscriber trait 与注册表
   │  └─ bridge.rs                Tauri emit 桥接（前端 listen）
   ├─ logging/                    日志系统
   │  ├─ mod.rs                   初始化 + 宏 + #[cfg(test)] 单测
   │  ├─ appender.rs              落盘与轮转
   │  └─ bridge.rs                log crate 全局 backend
   └─ plugins/                    WASM 插件系统（第二期）
      ├─ mod.rs                   InstallPreview / InstalledPlugin 形状
      ├─ service.rs               两段式安装编排与稳定错误码
      ├─ manifest.rs              清单解析与校验
      ├─ package.rs               .mslplugin 容器解包
      ├─ permission.rs            权限常量 + 授权表 + 判定
      ├─ dependency.rs            semver 区间 + DAG 拓扑序 + 环与冲突检测
      ├─ registry.rs              已安装插件与授权表持久化
      ├─ runtime.rs               wasmtime 实例化与执行
      ├─ host_functions.rs        受控宿主能力（联网、粘贴板、文件、总线、日志）
      ├─ fs_path.rs               文件访问请求的路径解析
      ├─ fs_access.rs             私有目录外读写的授权判定
      └─ subscription.rs          插件总线订阅者与 on_event 分发
```

前端增量：`MeetStar-Launcher.Frontend/src/api/bus.ts`、`src/api/logs.ts`、`src/api/plugins.ts`、`src/components/PluginInstallDialog.tsx`、`src/components/PluginsView.tsx`、`src/components/LogView.tsx`，以及 `src/i18n/locales/zh-CN.ts` / `en-US.ts` 补键。

## 3. 契约清单

契约同步义务见 `AGENTS.md` 第 6 节：配置字段、错误码、command 名、事件名、构建入口变化时，同一变更内更新 `docs/development.md` 对应章节。

### 3.1 事件名（稳定，前端按名订阅）

| 事件名 | 载荷 | 发布方 |
|---|---|---|
| `apps.changed` | `LauncherApp[]` | `domain/library.rs` 库变更后 |
| `appearance.changed` | `AppearanceSettings` | `domain/library.rs` 外观写入后 |
| `plugin.installed` | `{ id, version }` | `plugins/service.rs` 安装确认后 |
| `plugin.uninstalled` | `{ id }` | `plugins/service.rs` 卸载后 |
| `plugin.failed` | `{ id, code, detail? }` | `plugins/host_functions.rs` 越权、`plugins/subscription.rs` 的 `on_event` 失败 |
| `log.written` | `{ level, tag, message }` | `logging/mod.rs`，供前端实时查看 |

`apps.changed` / `appearance.changed` 两个名字保留，与 `AGENTS.md` 第 9 节一致；前端现有 `src-tauri/src/main.rs:75-76` 的 `on_page_load` 手工推送改由总线发布。

### 3.2 command 名

新增：`log_read`、`log_list`、`plugin_install_prepare`、`plugin_install_confirm`、`plugin_install_reject`、`plugin_list`、`plugin_uninstall`、`plugin_invoke`、`plugin_take_pending_path`、`plugin_take_complete`、`dialog_pick_plugin`。`bus_subscribe` / `bus_unsubscribe` 未落地：订阅走 Tauri 事件与 `bus/` 的 Rust 注册表，不设 command。既有 23 个 command 名保持原样，实现迁移到 `commands/` 下对应文件。

### 3.3 错误码前缀（新增，对外协议）

`PLUGIN_PACKAGE_INVALID`、`PLUGIN_MANIFEST_INVALID`、`PLUGIN_ALREADY_INSTALLED`、`PLUGIN_NOT_FOUND`、`PLUGIN_USER_REJECTED`、`PLUGIN_PERMISSION_DENIED`、`PLUGIN_DEPENDENCY_MISSING`、`PLUGIN_DEPENDENCY_CONFLICT`、`PLUGIN_DEPENDENCY_CYCLE`、`PLUGIN_LAUNCHER_VERSION`、`PLUGIN_WASM_FAILED`、`LOG_READ_DENIED`。

同步点：`AGENTS.md` 第 9 节清单、`MeetStar-Launcher.Frontend/src/api/ipc.ts:15-34` 的 `IpcErrorCode`、`docs/development.md` 契约章节。既有四个前缀 `APP_NOT_FOUND:` / `EXECUTABLE_NOT_FOUND:` / `ACCOUNT_UNAVAILABLE` / `METHOD_NOT_FOUND` 保持原样。

### 3.4 配置字段与文件

新增 `plugins.json`（数据目录，与 `config.json` / `appearance.json` 同级）：`{ installed: [{ id, name, version, grantedPermissions }], grants: [{ pluginId, permissions }] }`。
`logs/host.log` 路径保持（`README.md:123` 已登记），新增轮转产物 `logs/host.<时间戳>.log`。
新增字段与文件在 `docs/development.md`「配置存储」登记。

### 3.5 权限项

按 `资源:动作` 命名：`network:fetch`、`clipboard:read`、`filesystem:read`、`filesystem:write`、`bus:subscribe`、`bus:publish`、`log:write`。
`wasm:execute` 为加载即隐含的能力，不列入用户授予清单。
权限判定规则见 5.6。

## 4. 第一期：地基（结构 + 日志 + 总线）

### 4.1 实施顺序与改动点

0. 新建 `docs/development.md`，写入架构与边界、仓库结构、配置存储、契约清单四章，并在 `docs/README.md` 索引登记一行。此步先于任何实现改动，依据 `AGENTS.md` 第 1 节第 6 步。
1. `src-tauri/src/` 按第 2 节目录树迁移 12 个既有 `.rs`：用 `git mv` 保留历史；`main.rs` 收缩为入口，`lib.rs` 承接 `main.rs:27-66` 的 Builder 装配与 `main.rs:33-58` 的 `generate_handler!` 清单；`commands.rs` 按业务域拆成 `commands/` 各文件，`normalize` 模块与 `commands.rs:421-447` 单测迁入 `commands/normalize.rs`；`account_invoke` 装配位与 `ACCOUNT_METHODS`（`commands.rs:343-362`）迁入 `commands/account.rs`，`accounts` feature 门保持。
2. 新增 `logging/`：`appender.rs` 写 `logs/host.log`，格式 `2026-12-06 16:30:00.123 [LEVEL] [tag] message`，单文件超 5 MiB 轮转、保留最近 10 份；`bridge.rs` 注册 `log` crate 全局 backend，让依赖库错误入盘；`mod.rs` 暴露 `init()`、落盘宏与 `flush()`。
3. 收敛日志散点：`launcher.rs:265` 的 `append_log`、`library.rs:96` 与 `library.rs:215` 的 `eprintln!` 改走 `logging`；启动失败、配置读写失败补业务日志点；`dialogs.rs` 宿主文案位置保持。
4. 新增 `bus/`：`event.rs` 定义 `Event` 与主题常量，`subscriber.rs` 定义 `Subscriber` trait 与注册表，`mod.rs` 实现 `publish`（同步分发，按主题过滤），`bridge.rs` 用 `AppHandle::emit` 推到前端。
5. 领域服务改 publish：`domain/library.rs` 在库变更与外观写入后发布对应事件；删除 `main.rs:59-63` 的 `on_page_load` 手工推送。
6. 前端接订阅：`src/api/bus.ts` 用 `@tauri-apps/api/event` 的 `listen`；`App.tsx:357-362` 的 `loadApps()` 保留为首次拉取，后续刷新走 `apps.changed`；外观、主题、首页文案、壁纸、选中游戏、强调色六个前端 localStorage 模块（`appearance.ts` / `theme.ts` / `home-copy.ts` / `wallpaper.ts` / `selected-game.ts`、`App.tsx:62-67` 的键）收敛到 `get_appearance` / `save_appearance` command 与 `appearance.changed` 订阅，使 `AGENTS.md` 第 9 节「外观唯一权威在 Rust 侧」成立。旧 localStorage 键做一次迁移读取后清除。
7. 前端日志查看器：`log_read` command 只读 `logs/` 目录内文件、超 2 MB 截断尾部并返回 `truncated` 标志；`src/components/LogView.tsx` 提供搜索、级别过滤、级别着色；`log.written` 事件支持实时追加。

### 4.2 测试计划

- `logging/appender.rs`：`rotate_if_needed(path, max_bytes, keep)` 纯函数单测，覆盖未超阈值、刚好超阈值、第 11 份删除、轮转文件名不冲突。
- `logging/bridge.rs`：`log::Log` backend 的级别过滤单测。
- `bus/mod.rs`：订阅者收到事件、按主题过滤、多订阅者、零订阅者 `publish` 不 panic 四组单测。
- `commands/normalize.rs`：迁移既有单测，断言数量与结果不变。
- 宿主三条必跑命令（`AGENTS.md` 第 8 节）：`cargo build --no-default-features --manifest-path src-tauri/Cargo.toml`、`cargo test --no-default-features --manifest-path src-tauri/Cargo.toml`、`cargo fmt --check --manifest-path src-tauri/Cargo.toml`。
- 前端四条：`pnpm test`、`pnpm build`、`pnpm lint`、`pnpm format:check`（`MeetStar-Launcher.Frontend/package.json:6-17`）。

### 4.3 验收

`--no-default-features` 构建 0 错误 0 警告；账户降级 `ACCOUNT_UNAVAILABLE` 行为不变；改一次外观设置后前端经 `appearance.changed` 刷新；制造一次启动失败后 `logs/host.log` 出现 `ERROR` 行；依赖库错误经桥接入盘。

## 5. 第二期：WASM 插件系统

### 5.1 实施顺序与改动点

1. `Cargo.toml` 增依赖：`wasmtime = "26"`、`wasmtime-wasi = "26"`、`zip = "2"`（仅 deflate）、`semver = "1"`、`reqwest = "0.12"`（blocking + native-tls）、`arboard = "3.6"`、`tauri-plugin-single-instance = "2.3"`；第一期已加 `log = "0.4"`、`chrono = { version = "0.4", default-features = false, features = ["clock"] }`。插件代码不设 feature 门，始终参与编译，让 `--no-default-features` 的必跑命令覆盖到插件单测。
2. `plugins/manifest.rs`：serde 结构 + 校验纯函数。
3. `plugins/package.rs`：`.mslplugin` 解包与路径穿越防护。
4. `plugins/dependency.rs`：依赖解析纯函数。
5. `plugins/permission.rs`：权限常量、授权表、判定纯函数。
6. `plugins/registry.rs`：`plugins.json` 读写往返。
7. `plugins/host_functions.rs`：六个受控宿主函数（日志、文件读写、总线发布、联网、粘贴板），每个先过 `permission::check`；联网与粘贴板经 `HostBackend` 接入真实系统能力，单测用桩后端。
8. `plugins/runtime.rs` / `plugins/session.rs`：`wasmtime_wasi::preview1::add_to_linker_sync` 注册 WASI 导入，宿主函数结果写回线性内存并作为 `hostResult` 返回；epoch 中断设上限。
9. `plugins/service.rs`：两段式安装编排、稳定错误码、`on_load` 失败发布 `plugin.failed`、缺失必选依赖预览与 confirm 阻断、跨插件依赖图从私有目录清单读回、夹具端到端单测。
10. `plugins/fs_path.rs` / `plugins/fs_access.rs`：相对路径落私有目录、绝对路径按授权表访问数据目录内路径。
11. `plugins/subscription.rs`：按 `subscribes` 与 `bus:subscribe` 授权注册总线订阅者，事件到达调用 `on_event`。
12. `commands/plugins.rs` 与 `commands/dialogs.rs`：两段式安装 command 与 `.mslplugin` 选择入口。
13. 前端：`src/api/plugins.ts`、`src/api/bus.ts`、`src/components/PluginInstallDialog.tsx`、`src/components/PluginsView.tsx`；i18n 两份补键，`locales.test.ts` 保持中英 key 一致。
14. 文件关联：`tauri.conf.json` 增加 `.mslplugin` 关联项；`second_instance.rs` 汇合冷启动 argv、第二实例转交 argv 与 macOS `RunEvent::Opened`，经 `plugin.openRequested` 事件与「取快照 → 回执」队列交给前端；应用内 `dialog_pick_plugin` 同步提供打开入口。
15. 夹具与示例工程：`src-tauri/tests/fixtures/sample.mslplugin`（含 `wasm32-wasip1` 模块、清单与 `assets/`）+ 端到端单测；`scripts/example-plugin/` 给出 Rust 源码，`node scripts/build-example-plugin.mjs` 生成二进制与夹具。

### 5.2 `.mslplugin` 容器格式

zip 容器，扩展名 `.mslplugin`，根目录固定包含：

```
manifest.json     必需，清单
plugin.wasm       默认入口，WASM 模块（wasm32-wasip1 目标）
assets/           可选，插件自带资源
```

入口文件名取清单的 `entry.wasm`：写别的名字时按清单解包，安装后统一落盘为私有目录的 `plugin.wasm`，`assets/` 原样复制。解包到临时目录后校验：件齐全、`manifest.json` 可解析、入口 WASM 非空、条目路径经规范化后落在目标目录内（拒绝 `..` 与绝对路径），`PLUGIN_PACKAGE_INVALID` 上报结构问题。本期不校验发布者签名（决策 D7）。

### 5.3 `manifest.json` schema

```json
{
  "id": "com.example.sample",
  "name": "示例插件",
  "version": "1.2.0",
  "minLauncherVersion": "0.2.0",
  "entry": { "wasm": "plugin.wasm" },
  "permissions": ["network:fetch", "clipboard:read", "filesystem:read", "filesystem:write"],
  "subscribes": ["apps.changed"],
  "dependencies": [
    { "id": "com.example.core", "version": "^1.0.0", "optional": false }
  ]
}
```

校验规则：`id` 为反向域名格式；`version` 与 `minLauncherVersion` 为合法 semver；`permissions` 只取 3.5 白名单；`subscribes` 只取事件主题白名单；`dependencies` 的 `version` 为合法 semver 区间；依赖 `id` 与自身 `id` 相同时报 `PLUGIN_MANIFEST_INVALID`；`minLauncherVersion` 高于宿主版本时报 `PLUGIN_LAUNCHER_VERSION`。

WASM 导出约定：三个导出都取 `(ptr: i32, len: i32) -> i32`，参数 JSON 写在 `ptr` 起 `len` 字节。宿主函数把结果 JSON 回写同一块内存，`plugin_invoke` 的 `hostResult` 是最后一次宿主调用的结果。`on_load` 在安装确认后调用，`on_event` 由总线订阅者调用，`on_command` 由前端「调用导出函数」入口调用；返回值 0 表示成功，非 0 由宿主记 `PLUGIN_WASM_FAILED`。

### 5.4 安装同意与授权流程

1. 用户选 `.mslplugin` 或双击关联文件 → `plugin_install_prepare`：解包、清单校验、依赖解析，返回 `{ id, version, permissions, dependencies, subscribes, resolvedOrder, missingRequired, skippedOptional }`，临时目录保留，磁盘上的 `plugins.json` 保持原样。
2. 前端 `PluginInstallDialog.tsx` 逐项列出权限（每项配中文说明）、订阅主题、依赖解析结果、缺失必选依赖与跳过的可选依赖；用户点「拒绝」则流程结束，临时目录清理，返回 `PLUGIN_USER_REJECTED`。
3. 用户点「同意并安装」→ `plugin_install_confirm`：缺失必选依赖非空时返回 `PLUGIN_DEPENDENCY_MISSING` 阻断；否则写入 `plugins.json` 的 `grantedPermissions`，复制入口 WASM 与 `assets/` 到 `{data_dir}/plugins/{id}/`，调用 `on_load`，注册插件为总线订阅者，发布 `plugin.installed`；`on_load` 失败发布 `plugin.failed`。
4. 运行时每次宿主函数调用先查授权表；授权表没有对应权限时返回 `PLUGIN_PERMISSION_DENIED` 并发布 `plugin.failed`；清单声明 `subscribes` 且授予 `bus:subscribe` 的插件注册为总线订阅者，事件到达调用 `on_event`。
5. 卸载清除授权表与插件目录，发布 `plugin.uninstalled`。

### 5.5 依赖解析规则

`resolve(root_id, installed, requested, edges) -> Result<Resolution, DependencyError>` 为纯函数：

- 按 semver 区间匹配已安装版本；必选依赖缺失写进 `Resolution.missing_required` 由预览展示，confirm 阶段返回 `PLUGIN_DEPENDENCY_MISSING` 阻断落盘。
- 同一 `id` 被多个区间约束且无交集时返回 `PLUGIN_DEPENDENCY_CONFLICT`。
- 依赖图按 `id` 建 DAG；`edges` 由 `installed_edges` 从各插件私有目录的 `manifest.json` 读回，检出环返回 `PLUGIN_DEPENDENCY_CYCLE`。
- `optional: true` 的依赖缺失时降级跳过，写入 `skipped_optional`。
- 拓扑图只保留真实存在的节点，缺失必选依赖不排进加载顺序。
- 解析在安装期静态完成，运行期按拓扑序加载。

### 5.6 权限判定规则

`permission::check` 判定非文件能力；`fs_path::resolve` 与 `fs_access::check_file_access` 判定文件读写，都是纯函数：

- 插件私有目录 `{data_dir}/plugins/{id}/` 内的相对路径读写默认放行，与授权表无关。
- 私有目录外路径用绝对路径表达：授权表含 `filesystem:read` 或 `filesystem:write` 且路径规范化后落在用户数据目录内时放行，缺授权或越出该根返回 `PLUGIN_PERMISSION_DENIED`。
- 相对路径中的 `..` 越出私有目录基准直接拒绝；绝对路径里的 `..` 越出用户数据目录同样拒绝。
- `network:fetch` 按授权表放行：reqwest 同步客户端发 GET，10 秒超时、非 2xx 报错、响应体上限 1 MiB，结果 JSON 含 `status` / `contentType` / `body`。
- `clipboard:read` 按授权表放行：arboard 在独立线程读取系统剪贴板文本，5 秒超时。
- `bus:subscribe` / `bus:publish` / `log:write` 各自独立校验；宿主函数结果写回插件线性内存并作为 `hostResult` 返回前端。
- 插件发布的事件经 `Event::plugin` 标记来源为 `plugin`，前端订阅侧可区分宿主事件与插件事件。

### 5.7 测试计划

| 模块 | 用例 |
|---|---|
| `manifest.rs` | 合法清单、缺字段、非法 id、非法 semver、未知权限、未知订阅主题、自引用依赖 |
| `package.rs` | 正常解包、缺 manifest.json、缺 plugin.wasm、zip slip 路径穿越拒绝 |
| `dependency.rs` | 必选缺失列入预览、可选降级、环、版本冲突、拓扑序、跨插件依赖图读回 |
| `permission.rs` / `fs_path.rs` / `fs_access.rs` | 私有目录内放行、外部绝对路径未授权拒绝、已授权放行、越出数据目录拒绝、相对 `..` 绕过拒绝 |
| `host_functions.rs` | 外部路径读写按授权表放行、越权返回 `PLUGIN_PERMISSION_DENIED` 并发布 `plugin.failed`；联网与粘贴板桩后端返回真实形状的 JSON |
| `subscription.rs` | 订阅者标识稳定、按 `subscribes` 与授权注册、事件到达调用 `on_event` |
| `registry.rs` | `plugins.json` 读写往返、缺文件按空表、损坏文件回落 |
| `runtime.rs` / `session.rs` | WASI 导入可实例化、宿主函数结果回传 `CallResult.host_result`、夹具加载 → `on_load`；epoch 中断防死循环 |
| `service.rs` | 两段式编排、夹具端到端安装与调用、缺失必选依赖预览后 confirm 阻断、`on_load` 失败发布 `plugin.failed` |
| `package.rs` | 正常解包、缺文件、zip slip、自定义 `entry.wasm` 生效、`assets/` 清单 |
| `second_instance.rs` | 扩展名与存在性筛选、队列取快照不清空、回执移除、去重 |
| 前端 | 权限与订阅主题渲染、拒绝路径无请求发出、文件关联队列取快照与回执、`on_command` 调用入口、两份语言包 key 一致（`locales.test.ts`） |

其余回归：宿主三条必跑命令、前端四条命令，与 4.2 相同。

### 5.8 验收

应用内选 `sample.mslplugin` 或双击关联文件 → 对话框列出权限、订阅主题与依赖 → 拒绝后 `plugins.json` 无记录 → 同意后 WASI 模块加载成功、联网与粘贴板宿主函数返回真实结果 → 插件发布事件带 `source=plugin` 被前端收到、总线订阅者收到事件并调用 `on_event` → 越权调用返回 `PLUGIN_PERMISSION_DENIED`、发布 `plugin.failed` 且 `logs/host.log` 有记录 → `plugin_invoke` 的 `hostResult` 带宿主函数结果 → 卸载后目录与授权表清空、订阅者按标识摘除。

## 6. 文档与规范同步清单

| 文件 | 同步内容 | 时机 |
|---|---|---|
| `docs/development.md` | 新建：架构与边界、仓库结构、配置存储、契约清单四章 | 第一期步骤 0，先于实现 |
| `docs/README.md` | 索引登记 `development.md` 与本文 | 各文档创建时 |
| `AGENTS.md` 第 2 节 | 项目结构表：业务模块位置改为 `src-tauri/src/domain/`，新增 `bus/` / `logging/` / `plugins/` 行 | 第一期 |
| `AGENTS.md` 第 5 节 | 「宿主按业务域一文件组织」改为「宿主按技术层分目录、按业务域分文件，结构见 `docs/development.md`」；结构权威指向 `docs/development.md` | 第一期 |
| `AGENTS.md` 第 9 节 | 错误码清单补 3.3 的 12 个前缀；事件订阅描述补 `bus/` | 两期各一次 |
| `AGENTS.md` 第 10 节 | 日志条款由「`launcher.rs` 的 `append_log`」改为「`logging/` 模块」 | 第一期 |
| `README.md` | 「仓库结构」树（:20-45）同步为新形态并指向 `docs/development.md`；「配置存储」补 `plugins.json` 与轮转产物；「约定」补错误码与事件名 | 两期各一次 |
| `CHANGELOG.md` | 两期各一条用户可见变更 | 各期收尾 |

`README.md` 的「仓库结构」树属对外文档同步，结构权威仍以 `docs/development.md` 与 `AGENTS.md` 第 2 节为准。

## 7. 依赖与构建影响

- 新增依赖全部落在 `src-tauri/Cargo.toml` 的 `[dependencies]`：`wasmtime`、`wasmtime-wasi`、`zip`、`semver`、`reqwest`（blocking）、`arboard`、`tauri-plugin-single-instance`。`edition = "2021"` 与 `default = ["accounts", "downloader"]` 保持原样；`--no-default-features` 仍覆盖插件与总线代码。
- `panic = "abort"` + `lto = "fat"` + `opt-level = "s"`（`src-tauri/Cargo.toml:27-32`）保持原样；wasmtime 26 会让 release 编译时间上升，风险见第 8 节。
- `tauri.conf.json:31-34` 的 `bundle.targets` 保持 `["nsis", "dmg"]`；文件关联项追加在 `bundle` 内。
- `src-tauri/account-bridge/` 及其 Windows 侧 `libloading`（`src-tauri/account-bridge/Cargo.toml:25`）不动。
- 前端不新增运行时依赖，`@tauri-apps/api` 已含 `event` 模块（`package.json:26`）。

## 8. 风险与回退

| 风险 | 缓解 | 回退 |
|---|---|---|
| wasmtime 26 与 `edition 2021` + `panic="abort"` + fat LTO 组合未验证 | dev profile 三条必跑命令已通过，release 组合未跑 | 锁定 wasmtime 版本或调整 release profile；后者属构建配置变更，单独确认后执行 |
| 文件读写放开到私有目录外，插件可读用户文件 | 安装对话框逐项列出 `filesystem:read` / `filesystem:write` 并由用户显式同意；运行时按授权表校验；请求路径记入日志 | 收紧为仅私有目录，权限项改为 `filesystem:private` |
| 本期无签名与来源校验（决策 D7） | `PLUGIN_PACKAGE_INVALID` 只校验结构；文档写明来源由用户自行判断 | 后续按 Ed25519 信任链补 |
| 总线同步 `publish` 在 UI 线程，插件 `on_event` 死循环会卡窗口 | wasmtime epoch 中断设每调用上限（默认 100 ms），超时返回 `PLUGIN_WASM_FAILED` | 插件事件改投递到独立工作线程 |
| 外观权威收回 Rust 改变前端 localStorage 语义 | 迁移一次旧键后清除；`appearance.json` 字段保持兼容 | 保留前端只读缓存，写入仍走 command |
| 12 个文件移动丢失 git 历史 | 统一用 `git mv` | 无 |
| 前端 `listen` 受 capability 限制 | 构建前核对 `src-tauri/gen/schemas/acl-manifests.json` 的 `core:event` 权限，缺则补 `capabilities/default.json` | 退回轮询拉取 |

## 9. 未验证项

- NSIS / DMG 安装包实际注册 `.mslplugin` 关联后的双击行为：本机只验证了配置结构与宿主侧入口，未产出安装包。
- macOS 构建环境缺失，WASM 运行时在 macOS 的编译与签名未验证；`RunEvent::Opened` 分支按 tauri 2.13 的 macOS cfg 编写，未在 macOS 实跑。
- release profile（`panic = "abort"` + fat LTO）与 wasmtime 26 的组合未跑真实 release 构建。
- `scripts/example-plugin/` 的 Rust 源码需 `rustup target add wasm32-wasip1` 才能编译；本机该目标缺失，脚本用 Node 直接拼出等价二进制与夹具，Rust 源码路径未实跑。
- 参考项目 4 个 git submodule 在本机为空检出，其内部 crate 结构未验证。
