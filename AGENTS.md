# MeetStar Launcher 项目规范

本文件约束本项目的所有 AI 编码助手与协作者，为强制要求。规范融合自 EuoraCraft-Launcher（变更流程、代码风格、注释与文档纪律、IPC 边界原则）与 Qomicex.Tauri（AI 协作硬规则与前端约束），按本项目实际裁剪。

冲突时优先级：本文件 > 各目录 README。用户明确指令优先于仓库默认约定。

## 0. 核心规则（硬规则）

1. **必须理解自己的代码**：无法解释的改动不要提交。
2. **默认最小改动**：不顺手重构、不格式化无关文件、不改公共 API。
3. **注释只解释非显然的 why、约束与坑**，不复述实现（细则见第 4 节）。
4. **提交信息只写工程事实**：根因、方案、验证、风险、refs；禁止夸赞、免责声明、AI 对话残留、自我评价、emoji。
5. **不得声称运行过未运行的命令**：测试与构建结果必须来自真实执行。
6. **推送远端必须获得用户明确同意**（详见第 7 节）。
7. **禁止限定词免责**：产出中不得出现第 11 节的禁用短语，有结论说结论、没结论写「未验证」。

## 1. 变更工作流

涉及功能更改、新增、删除的变更按以下流程推进；未获用户确认前，禁止进入实施阶段：

1. **理解需求**：澄清意图、目标与验收标准；不明确先提问，不得臆测。
2. **调研现状**：检索代码、文档与契约，弄清既有约定与被影响模块；改动 `account.*` 协议时核对账户子模块联动（第 2 节）。
3. **分析变更**：评估改动难度、发生位置与修改是否全面，识别副作用与关联依赖（归一化守卫、IPC 契约、语言包、封面 slug 规则）。
4. **询问用户并总结多套方案**：给出可选方案及权衡，由用户选择或调整；重大变更不得只给单方案直接实施。
5. **制定实施文档**：将选定方案整理为可执行步骤（改动点、实施顺序、测试计划）。新增功能、结构性与跨模块变更必须落成文字供用户审阅；缺陷修复与小改动可在对话中给出方案，用户确认即实施。
6. **确认后实施**：用户要求修改则回到第 4/5 步；用户选择暂缓则停止并保留结论，不得擅自继续。实施时结构性变化先更新 `docs/development.md` 的架构与边界章节再动实现。
7. **总结工程**：变更内容、实际执行的验证与结果、影响范围、后续注意点。

## 2. 技术栈与项目结构

| 层 | 技术 | 位置 |
|---|---|---|
| 界面 | WebView 前端（React 19 + radix-ui） | `MeetStar-Launcher.Frontend/` |
| 宿主 | Rust + Tauri 2 | `src-tauri/` |
| 业务模块 | config / library / launcher / detection / steam / covers / artwork / avatar / dialogs | `src-tauri/src/domain/` |
| 命令层 | list_apps / save_app / get_appearance 等 Tauri command | `src-tauri/src/commands/` |
| 事件总线 | 领域事件发布与订阅分发 | `src-tauri/src/bus/` |
| 日志 | 分级落盘、轮转、依赖库桥接 | `src-tauri/src/logging/` |
| WASM 插件 | 清单、权限、依赖、运行时、宿主能力 | `src-tauri/src/plugins/` |
| 单实例与外部打开 | 第二实例 argv 转交、文件关联路径队列 | `src-tauri/src/second_instance.rs` |
| 示例插件 | `wasm32-wasip1` 源码与构建脚本 | `scripts/example-plugin/`、`scripts/build-example-plugin.mjs` |
| 账户 | Paradox 账户模块（私有） | `MeetStar-Launcher.Accounts/`（私有仓库，子模块） |
| 装配边界 | 「方法名 → 处理器」表，宿主不解释语义 | `src-tauri/src/commands/account.rs` 的 `account_invoke` |
| 项目文档 | 架构、契约、指南等说明文档 | `docs/`（索引 `docs/README.md`） |

- 平台范围：仅 Windows 与 macOS。`config.rs` / `steam.rs` 的其他目标直接 `compile_error!`。
- **账户逻辑一律写在 `MeetStar-Launcher.Accounts/` 子模块内**：协议、数据形状、`account.*`
  处理器、错误码都不得回流到主仓。主仓只保留装配（`commands/account.rs` 的方法名表与
  `account_invoke` 装配位，受 `accounts` feature 门保护）。
- 账户子模块缺席时应用必须仍能构建运行：`cargo build --no-default-features`，
  `account_invoke` 报 `ACCOUNT_UNAVAILABLE`，界面按「账户模块不可用」降级，
  不得靠捕获「方法不存在」兜底。
- 模块方法表保持中立：宿主认识方法名（用于路由），业务语义全部在子模块桥接 crate 内。
- C# 宿主（WPF / OrielWeb）已于 2026-12 移除，仓库里没有 .NET 工程；
  `MeetStar-Launcher.Accounts` 子模块的账户实现也是 Rust（`bridge-rust/`），
  主仓以桥接 crate 形式接入。

## 3. 代码风格与命名

格式与命名按宿主、前端分别约定；同一业务概念在 Rust 侧、前端与语言包中保持同一名称（如「条目」「外观」「启动记录」）。

### 3.1 宿主（Rust）

- 格式权威是 `cargo fmt`（CI 跑 `cargo fmt --check`）；不引入第二套格式化器，不格式化无关文件。
- 命名沿用 Rust 惯例：模块、函数、局部变量 `snake_case`；类型与 trait `PascalCase`；常量 `SCREAMING_SNAKE`。
- 名称直接表达业务对象、动作与结果：禁止项目自造缩写、无定义的隐喻和无法说明职责的泛化名称；`Manager` / `Context` / `Helper` 类名称必须对应真实职责。
- 布尔名以 `is_` / `has_` / `can_` / `should_` 开头；集合用复数名；映射名体现键与值（如 `app_by_name`）；路径变量带 `_path` / `_dir` / `_file` 后缀，禁用 `path1` / `temp` / `data` 等模糊名。
- 配置与 IPC 数据形状以 serde camelCase 为准（`models.rs`）：`LauncherApp` / `AppearanceSettings` 新增字段必须带 `#[serde(default)]`，旧配置缺字段按默认回落，并在 `docs/development.md`「配置存储」登记字段。
- 错误码前缀（`APP_NOT_FOUND:`、`EXECUTABLE_NOT_FOUND:`、`ACCOUNT_UNAVAILABLE`、`METHOD_NOT_FOUND` 及 `PLUGIN_*` / `LOG_READ_DENIED`）是对外协议：新增前缀必须在同一变更中更新 `docs/development.md`「契约」清单与前端按码分支处。

### 3.2 前端（TypeScript + React）

- 文件名：React 组件 PascalCase（`components/ui/Btn.tsx`）；纯函数工具与模块 camelCase（`src/format.ts`）；测试与源文件同目录同名 `.test.ts`。
- 公共函数显式标注参数与返回类型；`any` 只允许出现在 IPC、JSON 等不可信边界，进入业务层尽快收敛为 `src/types.ts` 的明确形状。
- 业务命名遵循 3.1 的同一原则；用户可见文案一律走 `src/i18n/` 语言包，组件内不硬编码。

## 4. 注释规范

- 代码注释与文档注释用中文。
- 文件头：`src-tauri/src/` 每个生产模块以 `//!` 模块文档开头，写清模块职责与边界、
  平台与依赖前提、关键约束与坑；不复述实现，不写已删除组件的历史对照
  （历史沿革归 CHANGELOG 与提交信息）。
- 公开项：`pub` 函数、结构与关键字段用 `///` 文档注释说明职责与失败语义——返回 `None` / `Err` 的条件、调用方需要做的回退；失败语义写到可执行（谁回退、谁报错），不写「处理失败」这类空描述。
- 注释解释非显然的 why、约束与坑（核心规则 3 的细则）：算法出处、平台差异、体积与性能约束值得写；逐行复述实现的注释值得删；指涉其他文件的注释给出当前真实存在的文件名。
- 小节分隔统一 `// ---------- 名称 ----------`，仅此一种装饰性注释；其余位置不画分隔线。
- 不留无触发条件的 TODO：「以后优化」要么写明触发条件与验收方式，要么删掉。
- 前端公开导出用中文 JSDoc 简述职责与失败语义，原则同上；组件内部注释从简。

## 5. 目录与文件结构

- 结构权威在 `docs/development.md`「仓库结构」与本文件第 2 节：新建、移动或删除文件与目录必须同步这两处，只改一处视为变更未完成。
- 项目文档（架构、契约、指南等开发说明）统一放在根目录 `docs/` 下，索引写在 `docs/README.md`
  并在新增文档时登记；README 面向用户，不在其「仓库结构」中登记开发文档目录。
- 宿主按技术层分目录、按业务域分文件（`src-tauri/src/` 下 `commands/` / `domain/` / `bus/` / `logging/` / `plugins/`）：新能力先判断能否归入现有模块；确无归属再新建文件，文件头按第 4 节写明职责。结构以 `docs/development.md`「仓库结构」为准。
- 前端目录职责：`src/api/` 只放 IPC 桥接与数据获取；`src/components/ui/` 放跨视图复用的公共组件；`src/components/` 放业务视图；纯函数工具为单文件模块；语言包集中在 `src/i18n/`；样式集中在 `src/styles/`。
- 动效归口 `src/motion.ts`：时长与缓动读 `styles/tokens.css` 的 `--dur-*` / `--ease-*` 令牌，入场与出场补间只走它的 `playEnter` / `playExit` 与 `useEnter` / `useInnerDialog` / `useForceMountPresence`。组件内不写 GSAP 时序常量，也不新增生命周期类 `@keyframes`；hover、press 等 micro-transition 仍写在 CSS 里。
- 测试跟实现走：Rust 单测用 `#[cfg(test)]` 放在实现文件内（现有 `commands/normalize.rs` 归一化守卫、`domain/covers.rs` 的 `slug` 均如此）；前端 `.test.ts` 与源文件同目录。
- 生成资源以脚本为准：`src-tauri/covers/` 由 `scripts/prepare-covers.ps1` 生成并经 rust-embed 嵌入，手工改动视为损坏资源；图标与文案辅助脚本同理（`scripts/`）。
- 账户逻辑禁入主仓（第 2 节边界）：涉及账户的新目录先回到子模块仓实现。

## 6. 文档纪律（README 等对外文档）

- 适用 `README.md` 及其他面向仓库外读者的文档；CHANGELOG 与提交信息按各自的规范走。
- 收录标准：读者能否据此完成安装、构建、开发、发布，或据此理解架构边界与行为契约；按此标准筛选，其余删除。
- 禁止收录：开发过程流水账（实测数字、阶段对比、调试记录）、没有触发条件与执行者的未来计划、营销性形容词、与仓库现状脱节的承诺。
- 变更历史归 `CHANGELOG.md` 与提交信息；实测数据归验证记录与提交正文，对外文档只写读者需要的事实。
- 契约同步义务：配置字段、错误码、command 名、事件名、构建入口发生变化时，同一变更内更新 `docs/development.md` 对应章节。

## 7. Git 与远端交付

- 提交信息遵循 Conventional Commits：`<type>(<scope>): <summary>`，正文写根因、方案、验证。
- 账户子模块与主仓同步交付：改子模块 → 子模块仓提交推送 → 主仓更新指针（本操作受推送授权约束）。
- **未经用户明确同意，禁止 `git push`、发布或向他人发送任何内容。** 本地提交不需要授权。
- 提交前确认不混入无关文件（用 `git status` 逐项核对，慎用 `git add -A`）。

## 8. 必跑命令

### 宿主（Rust + Tauri）

```bash
cargo build --no-default-features --manifest-path src-tauri/Cargo.toml   # 0 错误 0 警告为合格线
cargo test --no-default-features --manifest-path src-tauri/Cargo.toml
cargo fmt --check --manifest-path src-tauri/Cargo.toml
```

有账户子模块桥接 crate 的环境可去掉 `--no-default-features` 构建 `accounts` feature。

## 9. 分层与边界

- 前端只做布局与渲染，业务状态权威在 Rust 侧 `domain/library.rs` 的 `Library`（Mutex 保护），
  前端经 command 拉取与事件（`apps.changed` / `appearance.changed`）刷新。
- 外观的唯一权威是 `Library.appearance` + `commands/normalize.rs` 的归一化守卫：
  主题、材质、强调色、背景都经归一化后持久化，前端不各自缓存一份设置语义。
- 领域服务改状态后由 `bus/` 发布事件，总线分发到 Rust 订阅者、前端订阅者与插件订阅者；
  事件名与载荷登记在 `docs/development.md`「契约」。
- 用户输入视为不可信：路径、参数在进入服务模块前校验（绝对路径、存在性、上限）。
- 业务失败由 command 返回带稳定码前缀的错误串，前端按码分支，
  不依赖错误文案。错误码清单见 `docs/development.md`「契约」。
- 文案走前端语言包；Rust 侧 dialog 过滤器标题等宿主文案集中在 `domain/dialogs.rs`。

## 10. 通用工程原则（摘录）

- 同一业务状态只有一个权威维护者；派生值优先计算。
- 不新增固定行数/嵌套门槛；以业务流程可读性为准，提前返回、语义化局部变量。
- 新增抽象层必须指出当前调用方与解决的问题，"未来可能扩展"不作为依据。
- 区分首次缺文件、未配置、数据损坏、网络失败与程序缺陷，不得用空数据掩盖失败；禁止无说明吞异常。
- 日志统一走 `logs/host.log`（`logging/` 模块，分级落盘与轮转），不散落 `println!` / `eprintln!`。
- 界面不使用任何渐变：层次靠底色浓度、描边与阴影表达，颜色只有一个强调色。唯一例外是首页底部暗角，遮罩需要溶进壁纸，硬边会把画面与按钮割开。

## 11. 表述纪律：禁用限定词

适用于代码注释、提交信息、文档与契约说明、代码评审意见，以及 AI 助手对本项目用户的答复。这类短语的共同问题是**用措辞规避判断**：既不说结论，也不指出缺什么，读者拿不到任何可执行信息。出现即按缺陷处理，不接受"只是文风"的解释。

### 11.1 写作准则

| 处境 | 写法 |
|---|---|
| 有证据 | 直接陈述结论 + 证据位置（`文件:行号`、命令与真实输出、commit） |
| 无证据 | 写「未验证」+ 缺的是哪一步、哪个环境，并列为待办 |
| 需要区分两个状态 | 两个状态分别命名，各用肯定句描述，让判定条件可执行 |

### 11.2 禁用清单

完整词表在 `scripts/forbidden-words.txt`（一行一条，`git grep -Ff` 直接读取），下面按类列出同一份内容。新增词条两处一起改。

- **认知与证明**：不能证明、无法证明、不证明、只能证明、不足以证明、只能说明、无法说明、不足以说明、不能说明、不能确认、不能确定、不能认定、不能断定、不能断言、不能推断、不能推出、不能明确、不能准确
- **等同、构成与范围**：不代表、不等于、不等同于、不构成、不意味着、并非、并不、不完全
- **处置与视角**：不能把、不能当作、不能当做、不能做、不能视为、不能直接、不能仅看、不能只看、不能仅凭、不能只凭、不能仅靠、不能据此
- **程度、频率与承诺**：未必、不必然、不一定、尚不能、还不能、仅仅能、不能保证、不保证、不能承诺、不能简单
- **语气与重述**：不是说、不能说、更准确地说、准确地说、更严谨地说、严格来说、严格意义上说
- **对举句式**：`不是 X，而是 Y`。`A 而不是 B`、`A 而非 B` 表达的是明确取舍，照常用

### 11.3 豁免与改写

单独的否定词（`不是`、`不能`、`未`、`非`）本身不禁用——判定分支、错误语义和排除法都要用它们；禁用的是它们堆叠出的免责短语。需要否定时给出具体条件与后果。

- ❌ 字段为空时**不能确定**配置状态 → ✅ 字段为 `null` 说明配置未写入，返回 `CONFIG_MISSING`
- ❌ 返回值**只能说明**请求已受理 → ✅ 返回 `202` 表示请求已受理，落库结果由 `account.status` 查询确认
- ❌ 这**不是** bug，**而是**设计取舍 → ✅ 这是设计取舍：账户写入在 UI 线程外排队，失败由 `ACCOUNT_WRITE_FAILED` 上报

### 11.4 自查

提交前跑这两条，都无输出才提交（本文件与词表文件自身是词条来源，需排除）：

```bash
# 固定词组：直接读词表，不用维护正则
git grep -nFf scripts/forbidden-words.txt -- . ':!AGENTS.md' ':!scripts/forbidden-words.txt'

# 对举句式：排除「而不是」这种明确取舍
git grep -nE '(^|[^不])而是' -- . ':!AGENTS.md' ':!scripts/forbidden-words.txt'
```

`git grep` 只扫已跟踪文件，新增文件先 `git add -N <path>` 再跑。评审时把命中视为阻断项。
