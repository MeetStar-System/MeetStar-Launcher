# MeetStar-Launcher

MeetStar 桌面启动器 —— WinForms + WebView2 混合架构：C# 壳提供原生能力（启动进程、读写配置），UI 由 Vite + Vue 3 + TypeScript 构建。

## 技术栈

| 层 | 技术 |
|---|---|
| 宿主壳 | C# / .NET 10.0-windows / WinForms |
| WebView | Microsoft.Web.WebView2 |
| 前端 | Vue 3 + TypeScript + Vite + miuix-vue（独立仓库，以 git 子模块接入 `MeetStar-Launcher.Frontend/`） |
| 账户 | 私有子模块 `MeetStar-Launcher.Accounts/`（本仓库不含账户逻辑） |
| 通信 | WebView2 `PostWebMessage` 消息协议 v2（`{id, method, params}` ↔ `{id, ok, result \| error}`） |

## 仓库结构

```
MeetStar-Launcher/                  ← 主仓
├─ MeetStar-Launcher.slnx           解决方案（根目录）
├─ MeetStar-Launcher.Backend/       WinForms 宿主
│  ├─ Forms/                        窗体（MainForm 承载 WebView2）
│  ├─ Ipc/                          消息分发器、错误码、可选模块挂载
│  ├─ Services/                     业务逻辑（应用列表、进程启动、对话框）
│  ├─ Models/                       数据模型
│  └─ Serialization/                System.Text.Json 源生成上下文
├─ contracts/                       C# ↔ TS 契约（唯一事实来源）
├─ MeetStar-Launcher.Frontend/      子模块：Vue 3 UI
├─ MeetStar-Launcher.Accounts/      子模块：账户模块（私有仓，缺席时降级）
├─ scripts/                         构建/开发脚本
├─ Directory.Build.props            共享分析器/编译设置
└─ .editorconfig                    代码风格规范
```

## 开发

```bash
# 前端子模块是公开仓，可一并检出；账户子模块为私有仓，无权限时不要用 --recursive
git clone https://github.com/MeetStar-System/MeetStar-Launcher.git
git submodule update --init MeetStar-Launcher.Frontend
dotnet build MeetStar-Launcher.slnx

# 前端开发（包管理器：pnpm）
cd MeetStar-Launcher.Frontend && pnpm install && pnpm dev   # http://localhost:5173
```

> **`MeetStar-Launcher.slnx` 需要账户子模块在位。** 解决方案里显式列了子模块的库与测试工程，
> 这是 Visual Studio / Rider 的要求：IDE 的 NuGet 还原只处理「当前解决方案内」的工程，
> 仅靠后端的 `ProjectReference` 指向解决方案外的工程会报
> `NU1105 找不到项目信息（可能已被卸载或不属于当前解决方案）`。
> 没有账户子模块访问权时，**改用**：
>
> ```bash
> dotnet build MeetStar-Launcher.Backend/MeetStar-Launcher.Backend.csproj
> ```
>
> 该路径下 `Exists()` 条件引用不生效，构建照常通过，只是没有账户功能。CI 即按此构建。

### 前端子模块

子模块路径 `MeetStar-Launcher.Frontend/`，远端
`https://github.com/MeetStar-System/MeetStar-Launcher.Frontend.git`（`--recursive` 克隆时已一并检出）。

### 账户模块（子模块，私有）

Paradox 账户（登录、会话续期、资料、三方绑定、注册、订阅、EULA）的**全部实现**位于
私有子模块 `MeetStar-Launcher.Accounts/`，本仓库不保留任何账户逻辑——协议、数据形状、
`account.*` 处理器与错误码都在子模块内。后端只按「方法名 → 处理器」表把它挂到分发器上。

```bash
git submodule update --init MeetStar-Launcher.Accounts   # 需要私有仓访问权限
dotnet build MeetStar-Launcher.slnx
```

- 子模块已检出：后端条件 `ProjectReference` 生效，账户功能完整；库与测试工程都在解决方案内，
  `dotnet build/test MeetStar-Launcher.slnx` 会一并处理
- 子模块缺席（外部克隆、无凭据的 CI）：解决方案里的两个账户类目会变成悬空引用
  （`MSB3202 未找到项目文件`），因此这类环境**构建后端 csproj 而不是 slnx**；
  `Exists()` 条件让引用自动失效，`account.*` 不注册，`modules.list` 不含 `accounts`，
  前端据此展示「账户功能不可用」
- 账户模块会随宿主一起打包（单文件 exe），两个子模块的指针要与主仓同批提交

### 跨端改动流程

1. 前端/账户改动 → 在对应子模块仓内开发、提 PR、合入
2. 回主仓：`git submodule update --remote MeetStar-Launcher.Frontend`（账户同理）
3. 主仓提交指针变更，触发整包构建

## 构建与发布

**主发行形态：单文件 exe ≈1.9MB、不内置运行环境、前端已内嵌。**

```bash
powershell -File scripts/build.ps1                 # 主发行：单文件 exe（前端内嵌，含账户模块时更大）
powershell -File scripts/build.ps1 -SelfContained  # 备选：裁剪+压缩单文件 ≈28MB，内置 .NET 运行时

# 开发：一键起 Vite 开发服务器 + Debug 宿主
powershell -File scripts/dev.ps1
```

- 前端产物以 `EmbeddedResource` 嵌入宿主程序集，启动时解压到用户目录，
  经 WebView2 虚拟域名 `https://app.local/` 伺服——发行只有一个 exe，无 dist 目录
- 主发行需目标机装有 **.NET 10 Desktop Runtime** 与 **WebView2 Runtime**（Win11 内置；缺失时应用弹窗给出下载链接）
- 仅支持 Windows 10（1809+）/ 11：启动时检查系统版本，低于要求弹窗拒绝运行
- TFM 刻意不带 SDK 版本号（`net10.0-windows`）：带版本号会打包 ~23MB 的 WinRT 投影
  （`Microsoft.Windows.SDK.NET.dll`），应用不使用 WinRT API，无需承担
- 体积优化：System.Text.Json 源生成（`Serialization/AppJsonContext`，反射序列化已全部移除）；
  WinForms 裁剪仅自包含形态启用（`_SuppressWinFormsTrimError`，发布后请冒烟验证）

安装器（Inno Setup / MSIX）后续按需引入。

## 窗口形态

无边框窗口：原生标题栏由宿主剥离（`WM_NCCALCSIZE`），标题栏由前端绘制，
拖拽区域通过 WebView2 非客户区支持（CSS `app-region: drag`）实现，
窗口缩放与系统贴靠仍由 DWM 提供。窗口控制按钮经桥接调用宿主。

## 约定

- 提交信息遵循 Conventional Commits（`feat:` / `fix:` / `chore:` / `docs:` …）
- C# 代码风格由 `.editorconfig` 约束，构建时强制执行（`EnforceCodeStyleInBuild`）
- CI 会在每次构建前校验 frontend 子模块指针，防止主仓锁定过期前端
- 账户逻辑一律写进 `MeetStar-Launcher.Accounts/` 子模块，主仓不新增账户相关代码
  （唯一例外是 `MainForm` 里挂载模块方法表的两行，且受 `MEETSTAR_ACCOUNTS` 条件编译保护）

## License

MIT
