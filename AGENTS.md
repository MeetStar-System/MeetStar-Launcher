# MeetStar Launcher 项目规范

本文件约束本项目的所有 AI 编码助手与协作者，为强制要求。规范融合自 EuoraCraft-Launcher（变更流程与 IPC 边界原则）与 Qomicex.Tauri（AI 协作硬规则与前端约束），按本项目实际裁剪。

冲突时优先级：本文件 > `contracts/README.md` > 各目录 README。用户明确指令优先于仓库默认约定。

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
4. 实施：按选定方案执行；结构性变化先更新 `contracts/README.md` 再动两侧实现。
5. 验证：跑通第 4 节必跑命令；报告实际执行的检查与结果。
6. 总结：变更内容、测试结果、影响范围、后续注意点。

## 2. 技术栈与项目结构

| 层 | 技术 | 位置 |
|---|---|---|
| 宿主壳 | C# / .NET 10.0-windows / WinForms | `MeetStar-Launcher.Backend/` |
| WebView | Microsoft.Web.WebView2 | 同上 |
| 前端 | Vue 3 + TypeScript + Vite + miuix-vue | `MeetStar-Launcher.Frontend/`（独立仓库，子模块） |
| 账户 | Paradox 账户模块（私有） | `MeetStar-Launcher.Accounts/`（私有仓库，子模块） |
| 通信 | WebView2 PostWebMessage IPC | `Ipc/` ↔ `MeetStar-Launcher.Frontend/src/api/` |
| 契约 | `contracts/README.md` | 唯一事实来源 |

- 仓库为 **pnpm-managed**，前端只用 pnpm，不引入 npm/yarn lockfile。
- 解决方案文件为根目录 `MeetStar-Launcher.slnx`；不要在项目目录内创建重复 slnx。
- `MeetStar-Launcher.slnx` **必须列出账户子模块的库与测试工程**：IDE 的 NuGet 还原只处理
  解决方案内的工程，仅靠 `ProjectReference` 指向解决方案外会报 `NU1105`。因此该 slnx
  需要账户子模块在位；没有子模块的环境（无凭据 CI、外部克隆）构建
  `MeetStar-Launcher.Backend/MeetStar-Launcher.Backend.csproj` 而不是 slnx。
- **账户逻辑一律写在 `MeetStar-Launcher.Accounts/` 子模块内**：协议、数据形状、`account.*`
  处理器、错误码都不得回流到主仓。主仓只保留装配（`MainForm` 里挂载模块方法表，受
  `MEETSTAR_ACCOUNTS` 条件编译保护）与契约文档。
- 账户子模块缺席时后端必须仍能构建运行：`csproj` 用 `Exists()` 条件引用，
  前端经 `modules.list` 判定模块可用性，不得靠捕获 `METHOD_NOT_FOUND` 兜底。
- 模块注册表与分发器保持中立：宿主不认识具体方法名，也不解释 `ACCOUNT_*` 语义。

## 3. Git 与远端交付

- 提交信息遵循 Conventional Commits：`<type>(<scope>): <summary>`，正文写根因、方案、验证。
- 子模块与主仓同步交付：改前端 → 前端仓提交推送 → 主仓更新指针（本操作受推送授权约束）。
- **未经用户明确同意，禁止 `git push`、发布或向他人发送任何内容。** 本地提交不需要授权。
- 提交前确认不混入无关文件（用 `git status` 逐项核对，慎用 `git add -A`）。

## 4. 必跑命令

### 宿主（.NET）

```bash
dotnet build MeetStar-Launcher.slnx     # 0 错误 0 警告为合格线
```

### 前端（MeetStar-Launcher.Frontend/，pnpm）

```bash
pnpm install --frozen-lockfile
pnpm run typecheck       # vue-tsc
pnpm run lint            # eslint
pnpm run format:check    # prettier
pnpm run build           # typecheck + vite build
```

前端 CI 门槛：typecheck / lint / format:check 全部通过。

## 5. IPC 与契约边界

- `contracts/README.md` 是 C# ↔ TS 通信契约的唯一事实来源；改方法签名、错误码、消息结构必须先改契约再同步两侧实现。
- IPC 输入视为不可信：进入业务层前在 `IpcDispatcher` 校验类型、必要范围与结构，类型断言不等于运行时校验。
- 业务失败由 Services 抛出，IPC 层转换为稳定错误码（`IpcErrorCodes`）；**服务层不直接拼装前端协议**。
- 前端按 `error.code` 匹配分支，不依赖 `error.message` 文本。
- 错误码新增必须同步 `IpcErrorCodes.cs` 与 `MeetStar-Launcher.Frontend/src/api/ipc.ts` 的 `IpcErrorCode`。

## 6. 通用工程原则（摘录）

- 同一业务状态只有一个权威维护者；派生值优先计算。
- 不新增固定行数/嵌套门槛；以业务流程可读性为准，提前返回、语义化局部变量。
- 新增抽象层必须指出当前调用方与解决的问题，"未来可能扩展"不作为依据。
- 区分首次缺文件、未配置、数据损坏、网络失败与程序缺陷，不得用空数据掩盖失败；禁止无说明吞异常。
- 前端 `console` 仅允许 `warn`/`error`，其余级别为调试残留（ESLint 强制）。
- `@typescript-eslint/no-explicit-any` 当前为 warn，存量清零后升为 error。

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
