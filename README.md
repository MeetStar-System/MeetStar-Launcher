# MeetStar-Launcher

MeetStar 桌面启动器 —— WinForms + WebView2 混合架构：C# 壳提供原生能力（启动进程、读写配置），UI 由 Vite + Vue 3 + TypeScript 构建。

## 技术栈

| 层 | 技术 |
|---|---|
| 宿主壳 | C# / .NET 10.0-windows / WinForms |
| WebView | Microsoft.Web.WebView2 |
| 前端 | Vue 3 + TypeScript + Vite + miuix-vue（独立仓库，以 git 子模块接入 `frontend/`） |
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
├─ frontend/                        子模块：MeetStar-UI（待接入）
├─ scripts/                         跨仓构建/发布（规划中）
├─ Directory.Build.props            共享分析器/编译设置
└─ .editorconfig                    代码风格规范
```

## 开发

```bash
git clone --recursive https://github.com/MeetStar-System/MeetStar-Launcher.git
dotnet build MeetStar-Launcher.slnx

# 前端开发（包管理器：pnpm）
cd frontend && pnpm install && pnpm dev   # http://localhost:5173
```

### 接入前端子模块（创建 MeetStar-UI 仓库后）

```bash
git submodule add https://github.com/Meetsart-system/MeetStar-UI.git frontend
```

### 跨端改动流程

1. 前端改动 → 在 `frontend/` 内开发、提 PR、合入 MeetStar-UI
2. 回主仓：`git submodule update --remote frontend`
3. 主仓提交指针变更，触发整包构建

## 构建与发布

仅支持 Windows 10（1809+）/ 11：宿主 TFM 锁定为 `net10.0-windows10.0.17763.0`。

**主发行形态：单文件 exe、不内置运行环境**（`frontend/dist` 以外仅一个 exe）。

```bash
powershell -File scripts/build.ps1                 # 主发行：单文件 exe ≈25MB，需目标机装有 .NET 10 Desktop Runtime + WebView2
powershell -File scripts/build.ps1 -SelfContained  # 备选：裁剪+压缩单文件 ≈28MB，内置 .NET 运行时，仅需 WebView2

# 开发：一键起 Vite 开发服务器 + Debug 宿主
powershell -File scripts/dev.ps1
```

体积优化：发布启用 `PublishTrimmed`（自包含形态）+ System.Text.Json 源生成（`Serialization/AppJsonContext`，
全部 IPC/配置序列化走源生成，反射序列化不可用）。WinForms 官方未支持裁剪，项目通过
`_SuppressWinFormsTrimError` 显式接受——发布后请冒烟验证。

分发前提：目标机需 WebView2 Runtime（Win11 内置；缺失时应用会弹窗给出下载链接）。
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
