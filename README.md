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

## 版本与发布

版本号不手工维护：GitVersion 7 从 Git 提交历史算出 SemVer（规则在根目录 `GitVersion.yml`），
`scripts/version.ps1` 把结果写成两份生成物——

| 生成物 | 消费方 |
|---|---|
| `build/version.json` | `vite.config.ts` 的 `define`，注入 `__APP_VERSION__` / `__APP_COMMIT__` / `__APP_COMMIT_DATE__` / `__APP_DIRTY__` |
| `build/version.g.props` | 后端 `csproj` 导入为 `Version` / `AssemblyVersion` / `FileVersion` / `InformationalVersion` |

`build/` 在 `.gitignore` 内。`scripts/build.ps1`、`scripts/dev.ps1` 与 CI 都会先跑该脚本；
绕过它们直接 `dotnet build` 或 `pnpm dev` 时，前端停在占位版本 `0.0.0-dev`、程序集版本退回 SDK 默认值。

规则（workflow `GitHubFlow/v1`，tag 前缀 `v`/`V`，`next-version: 0.1.0`）：

- 无 tag：版本即 `next-version`（当前 `0.1.0`）
- 普通提交：Patch +1；提交信息含 `+semver: minor` / `+semver: major` 时按级提升（已在临时仓库实测 `0.2.0` → `1.0.0`）
- 发布：在 `main` 打 `vX.Y.Z`，该 tag 上的构建版本与 tag 完全一致
- 预发布后缀不进版本号：tag `v0.3.0-beta.1` 算出的版本是 `0.3.0`（实测），
  需要区分预发布时靠 tag 命名与发布说明标记

设置页「版本」行显示版本号、提交号、提交日期，工作区有未提交改动时额外标注，
用于确认手上这个 exe 对应的代码位置。变更记录见 `CHANGELOG.md`。

## 多语言

界面语言跟随 `navigator.language`（中文 → `zh-CN`，其余 → `en-US`），用户可在设置里切换，
选择记在 `localStorage['meetstar.locale']`，切换立即生效并同步 `<html lang>`。

- 语言包：`MeetStar-Launcher.Frontend/src/i18n/locales/zh-CN.ts` 与 `en-US.ts`，两份 key 结构必须一致
  （`locales.test.ts` 会比对 key 集合与非空文案）
- 文案一律用语义 key（`sidebar.home`、`account.fields.email`），源码不保留面向用户的字面量；
  key 按界面分区命名，通用词放 `common.*`
- 带数量时用 vue-i18n 复数语法：英文包写 `{count} game | {count} games`，
  调用 `t('statusbar.games', { count }, count)`
- naive-ui 的内置文案由 `App.vue` 的 `<NConfigProvider :locale :date-locale>` 提供，
  新增组件时不要绕过它自带的中文/英文
- 国家名与排序来自 `Intl.DisplayNames` / `Intl.Collator`（`src/countries.ts` 只存 ISO 码），
  不维护手写国名表
- 新增语言：加语言包文件 → 在 `src/i18n/index.ts` 的 `SUPPORTED_LOCALES` 与 `messages` 注册 →
  设置页自动出现新选项

## 开发辅助

```bash
pnpm run dev            # Vite + Vue DevTools 浮层（仅开发态注入）
pnpm run test           # Vitest（jsdom），含语言包一致性用例
pnpm run typecheck / lint / format:check
```

`?mock=1` 打开前端 mock：`src/api/mock.ts` 在 `window.chrome.webview` 上装一个假宿主，
提供 3 个示例游戏与整套 `account.*` 方法，浏览器里无需后端即可跑通界面。
mock 只在 `import.meta.env.DEV` 下安装，打包产物不含它。

## 游戏封面

游戏库页的封面是构建前就烘焙好的静态资源，不在运行时裁剪：

```powershell
# 素材目录里每个游戏一个子文件夹，封面文件名以 -ArtSuffix 结尾
./scripts/prepare-covers.ps1 -Source 'D:\art' -ArtSuffix '_showcase'
```

脚本输出 240x360 JPEG（quality 80）到 `MeetStar-Launcher.Frontend/src/assets/covers/`，
单张 14–19 KB，整个目录约 1.5 MB。竖版原图直接等比缩放；横版原图会先做一张低通放大的背景
再叠上清晰图，因此卡片永远是 2:3，横版作品也不会被裁掉主体。

- 文件名 = 标题的 slug（小写、非字母数字折成 `-`）。`src/game-covers.ts` 用同一套规则匹配，
  改规则要两边一起改。
- 文案型后缀在调用时传入而不是写进脚本：Windows PowerShell 5.1 读无 BOM 的 `.ps1` 会按 ANSI
  解码，脚本里不能出现非 ASCII 字符。
- 新增作品：把图放进素材目录重跑脚本即可，前端不需要改代码；缺封面的游戏退回首字母徽标。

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
