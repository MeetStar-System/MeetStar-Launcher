# MeetStar Launcher 项目规范

本文件约束本项目的所有 AI 编码助手与协作者，为强制要求。规范融合自 EuoraCraft-Launcher（变更流程与 IPC 边界原则）与 Qomicex.Tauri（AI 协作硬规则与前端约束），按本项目实际裁剪。

冲突时优先级：本文件 > 各目录 README。用户明确指令优先于仓库默认约定。

## 0. 核心规则（硬规则）

1. **必须理解自己的代码**：无法解释的改动不要提交。
2. **默认最小改动**：不顺手重构、不格式化无关文件、不改公共 API。
3. **注释只解释非显然的 why、约束与坑**，不复述实现。
4. **提交信息只写工程事实**：根因、方案、验证、风险、refs；禁止夸赞、免责声明、AI 对话残留、自我评价、emoji。
5. **不得声称运行过未运行的命令**：测试与构建结果必须来自真实执行。
6. **推送远端必须获得用户明确同意**（详见第 3 节）。
7. **禁止限定词免责**：产出中不得出现第 7 节的禁用短语，有结论说结论、没结论写「未验证」。

## 1. 变更工作流

涉及功能更改、新增、删除的变更按以下流程推进：

1. 理解需求：意图、目标与验收标准；不明确先提问，不臆测。
2. 调研现状：检索代码、文档与契约，弄清既有约定与被影响模块。
3. 分析与方案：给出可选方案及权衡，由用户选择；重大变更不得只给单方案直接实施。
4. 实施：按选定方案执行；结构性变化先更新 `README.md` 的架构与边界章节再动实现。
5. 验证：跑通第 4 节必跑命令；报告实际执行的检查与结果。
6. 总结：变更内容、测试结果、影响范围、后续注意点。

## 2. 技术栈与项目结构

| 层 | 技术 | 位置 |
|---|---|---|
| 界面 | WebView 前端（将迁移到 radix-ui） | `MeetStar-Launcher.Frontend/` |
| 宿主 | Rust + Tauri 2 | `src-tauri/` |
| 业务模块 | config / library / launcher / detection / steam / covers / artwork / avatar / dialogs | `src-tauri/src/` |
| 账户 | Paradox 账户模块（私有） | `MeetStar-Launcher.Accounts/`（私有仓库，子模块） |
| 装配边界 | 「方法名 → 处理器」表，宿主不解释语义 | `src-tauri/src/commands.rs` 的 `account_invoke` |

- 平台范围：本阶段仅 Windows 与 macOS。`config.rs` / `steam.rs` 的其他目标直接 `compile_error!`。
- **账户逻辑一律写在 `MeetStar-Launcher.Accounts/` 子模块内**：协议、数据形状、`account.*`
  处理器、错误码都不得回流到主仓。主仓只保留装配（`commands.rs` 的方法名表与
  `account_invoke` 装配位，受 `accounts` feature 门保护）。
- 账户子模块缺席时应用必须仍能构建运行：`cargo build --no-default-features`，
  `account_invoke` 报 `ACCOUNT_UNAVAILABLE`，界面按「账户模块不可用」降级，
  不得靠捕获「方法不存在」兜底。
- 模块方法表保持中立：宿主认识方法名（用于路由），业务语义全部在子模块桥接 crate 内。
- C# 宿主（WPF / OrielWeb）已于 2026-12 移除，仓库里没有 .NET 工程；
  `MeetStar-Launcher.Accounts` 子模块仍保留其 .NET 工程（子模块仓自行管理），
  主仓 Rust 侧以桥接 crate 形式接入。

## 3. Git 与远端交付

- 提交信息遵循 Conventional Commits：`<type>(<scope>): <summary>`，正文写根因、方案、验证。
- 账户子模块与主仓同步交付：改子模块 → 子模块仓提交推送 → 主仓更新指针（本操作受推送授权约束）。
- **未经用户明确同意，禁止 `git push`、发布或向他人发送任何内容。** 本地提交不需要授权。
- 提交前确认不混入无关文件（用 `git status` 逐项核对，慎用 `git add -A`）。

## 4. 必跑命令

### 宿主（Rust + Tauri）

```bash
cargo build --no-default-features --manifest-path src-tauri/Cargo.toml   # 0 错误 0 警告为合格线
cargo test --no-default-features --manifest-path src-tauri/Cargo.toml
cargo fmt --check --manifest-path src-tauri/Cargo.toml
```

有账户子模块桥接 crate 的环境可去掉 `--no-default-features` 构建 `accounts` feature。

## 5. 分层与边界

- 前端只做布局与渲染，业务状态权威在 Rust 侧 `library.rs` 的 `Library`（Mutex 保护），
  前端经 command 拉取与事件（`apps.changed` / `appearance.changed`）刷新。
- 外观的唯一权威是 `Library.appearance` + `commands.rs` 的 `normalize` 守卫：
  主题、材质、强调色、背景都经归一化后持久化，前端不各自缓存一份设置语义。
- 用户输入视为不可信：路径、参数在进入服务模块前校验（绝对路径、存在性、上限）。
- 业务失败由 command 返回带稳定码前缀的错误串（`APP_NOT_FOUND:`、
  `EXECUTABLE_NOT_FOUND:`、`ACCOUNT_UNAVAILABLE`、`METHOD_NOT_FOUND`），前端按码分支，
  不依赖错误文案。
- 文案走前端语言包；Rust 侧 dialog 过滤器标题等宿主文案集中在 `dialogs.rs`。

## 6. 通用工程原则（摘录）

- 同一业务状态只有一个权威维护者；派生值优先计算。
- 不新增固定行数/嵌套门槛；以业务流程可读性为准，提前返回、语义化局部变量。
- 新增抽象层必须指出当前调用方与解决的问题，"未来可能扩展"不作为依据。
- 区分首次缺文件、未配置、数据损坏、网络失败与程序缺陷，不得用空数据掩盖失败；禁止无说明吞异常。
- 日志统一走 `logs/host.log`（`launcher.rs` 的 `append_log`），不散落 `println!` / `eprintln!`。
- 界面不使用任何渐变：层次靠底色浓度、描边与阴影表达，颜色只有一个强调色。唯一例外是首页底部暗角，遮罩需要溶进壁纸，硬边会把画面与按钮割开。

## 7. 表述纪律：禁用限定词

适用于代码注释、提交信息、文档与契约说明、代码评审意见，以及 AI 助手对本项目用户的答复。这类短语的共同问题是**用措辞规避判断**：既不说结论，也不指出缺什么，读者拿不到任何可执行信息。出现即按缺陷处理，不接受"只是文风"的解释。

### 7.1 写作准则

| 处境 | 写法 |
|---|---|
| 有证据 | 直接陈述结论 + 证据位置（`文件:行号`、命令与真实输出、commit） |
| 无证据 | 写「未验证」+ 缺的是哪一步、哪个环境，并列为待办 |
| 需要区分两个状态 | 两个状态分别命名，各用肯定句描述，让判定条件可执行 |

### 7.2 禁用清单

完整词表在 `scripts/forbidden-words.txt`（一行一条，`git grep -Ff` 直接读取），下面按类列出同一份内容。新增词条两处一起改。

- **认知与证明**：不能证明、无法证明、不证明、只能证明、不足以证明、只能说明、无法说明、不足以说明、不能说明、不能确认、不能确定、不能认定、不能断定、不能断言、不能推断、不能推出、不能明确、不能准确
- **等同、构成与范围**：不代表、不等于、不等同于、不构成、不意味着、并非、并不、不完全
- **处置与视角**：不能把、不能当作、不能当做、不能做、不能视为、不能直接、不能仅看、不能只看、不能仅凭、不能只凭、不能仅靠、不能据此
- **程度、频率与承诺**：未必、不必然、不一定、尚不能、还不能、仅仅能、不能保证、不保证、不能承诺、不能简单
- **语气与重述**：不是说、不能说、更准确地说、准确地说、更严谨地说、严格来说、严格意义上说
- **对举句式**：`不是 X，而是 Y`。`A 而不是 B`、`A 而非 B` 表达的是明确取舍，照常用

### 7.3 豁免与改写

单独的否定词（`不是`、`不能`、`未`、`非`）本身不禁用——判定分支、错误语义和排除法都要用它们；禁用的是它们堆叠出的免责短语。需要否定时给出具体条件与后果。

- ❌ 字段为空时**不能确定**配置状态 → ✅ 字段为 `null` 说明配置未写入，返回 `CONFIG_MISSING`
- ❌ 返回值**只能说明**请求已受理 → ✅ 返回 `202` 表示请求已受理，落库结果由 `account.status` 查询确认
- ❌ 这**不是** bug，**而是**设计取舍 → ✅ 这是设计取舍：账户写入在 UI 线程外排队，失败由 `ACCOUNT_WRITE_FAILED` 上报

### 7.4 自查

提交前跑这两条，都无输出才提交（本文件与词表文件自身是词条来源，需排除）：

```bash
# 固定词组：直接读词表，不用维护正则
git grep -nFf scripts/forbidden-words.txt -- . ':!AGENTS.md' ':!scripts/forbidden-words.txt'

# 对举句式：排除「而不是」这种明确取舍
git grep -nE '(^|[^不])而是' -- . ':!AGENTS.md' ':!scripts/forbidden-words.txt'
```

`git grep` 只扫已跟踪文件，新增文件先 `git add -N <path>` 再跑。评审时把命中视为阻断项。
