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
| 通信 | WebView2 PostWebMessage IPC | `Ipc/` ↔ `MeetStar-Launcher.Frontend/src/api/` |
| 契约 | `contracts/README.md` | 唯一事实来源 |

- 仓库为 **pnpm-managed**，前端只用 pnpm，不引入 npm/yarn lockfile。
- 解决方案文件为根目录 `MeetStar-Launcher.slnx`；不要在项目目录内创建重复 slnx。
- 私有账户模块不在本仓：用 `MEETSTAR_ACCOUNTS_PROJECT` 环境变量注入其 csproj 路径后，
  `Accounts/PrivateAccountAdapter.cs` 才会参与编译；未注入时账户 IPC 降级为
  `ACCOUNT_UNAVAILABLE`，CI 因此无需访问私有仓。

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
