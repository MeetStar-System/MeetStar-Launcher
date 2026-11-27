# MeetStar-Launcher

MeetStar 桌面启动器 —— WinForms + WebView2 混合架构：C# 壳提供原生能力（启动进程、读写配置），UI 由 Vite + Vue 3 + TypeScript 构建。

## 技术栈

| 层 | 技术 |
|---|---|
| 宿主壳 | C# / .NET 10.0-windows / WinForms |
| WebView | Microsoft.Web.WebView2 |
| 前端 | Vue 3 + TypeScript + Vite + miuix-vue（独立仓库，以 git 子模块接入 `MeetStar-Launcher.Frontend/`） |
| 通信 | `AddHostObjectToScript`（C# ↔ JS 桥接） |

## 仓库结构

```
MeetStar-Launcher/                  ← 主仓（Backend 直管）
├─ MeetStar-Launcher.slnx           解决方案（根目录）
├─ MeetStar-Launcher.Backend/       WinForms 宿主
│  ├─ Forms/                        窗体（MainForm 承载 WebView2）
│  ├─ Bridge/                       JS↔C# 桥接
│  ├─ Services/                     业务逻辑
│  ├─ Models/                       数据模型
│  └─ Resources/                    原生资源
├─ contracts/                       桥接协议契约（规划中）
├─ MeetStar-Launcher.Frontend/      子模块：MeetStar-Launcher.Frontend（Vue 3 UI）
├─ scripts/                         跨仓构建/发布（规划中）
├─ Directory.Build.props            共享分析器/编译设置
└─ .editorconfig                    代码风格规范
```

## 开发

```bash
git clone --recursive https://github.com/MeetStar-System/MeetStar-Launcher.git
dotnet build MeetStar-Launcher.slnx

# 前端开发（包管理器：pnpm）
cd MeetStar-Launcher.Frontend && pnpm install && pnpm dev   # http://localhost:5173
```

### 前端子模块

子模块路径 `MeetStar-Launcher.Frontend/`，远端
`https://github.com/MeetStar-System/MeetStar-Launcher.Frontend.git`（`--recursive` 克隆时已一并检出）。

### 账户模块

Paradox 账户（登录、资料、三方绑定、注册、订阅）的实现不在本仓库。开发机把
`MEETSTAR_ACCOUNTS_PROJECT` 指向私有账户工程后，`Accounts/PrivateAccountAdapter.cs`
才会参与编译并被 `ProjectReference` 引用：

```powershell
$env:MEETSTAR_ACCOUNTS_PROJECT = '<私有账户工程 csproj 的绝对路径>'
dotnet build MeetStar-Launcher.slnx
```

未注入时仍可正常构建运行：账户页提示「未包含账户模块」，其余功能不受影响，
CI 因此也不需要访问私有仓。契约见 `contracts/README.md` 的 `account.*` 段。

### 跨端改动流程

1. 前端改动 → 在 `MeetStar-Launcher.Frontend/` 内开发、提 PR、合入前端仓
2. 回主仓：`git submodule update --remote MeetStar-Launcher.Frontend`
3. 主仓提交指针变更，触发整包构建

## 构建与发布

**主发行形态：单文件 exe ≈1.75MB、不内置运行环境、前端已内嵌。**

```bash
powershell -File scripts/build.ps1                 # 主发行：单文件 exe ≈1.75MB（前端内嵌）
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

## License

MIT
