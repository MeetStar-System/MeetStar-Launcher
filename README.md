# MeetStar-Launcher

MeetStar 桌面启动器 —— 纯 WPF 原生界面：.NET 10 一侧承担全部能力（进程启动、游戏探测、配置读写、账户装配），界面用自建 ResourceDictionary 复刻 Material 3 Expressive 的机制（单强调色、零渐变、统一圆角、材质分档），不依赖任何第三方 UI 库。

## 技术栈

| 层 | 技术 |
|---|---|
| 界面 | WPF（.NET 10.0-windows），自建 ResourceDictionary 令牌与控件模板 |
| 宿主能力 | 同进程服务层：配置、进程启动、Paradox 探测、Steam 库与美术资源、头像 |
| 窗口材质 | DWM 系统背板 + `SetWindowCompositionAttribute` 亚克力互操作（`Interop/`） |
| 账户 | 私有子模块 `MeetStar-Launcher.Accounts/`（本仓库不含账户逻辑），按「方法名 → 处理器」表装配 |
| 多语言 | `.resx` + `ResourceManager`，由 `scripts/gen-strings.mjs` 从 `.resx` 生成强类型访问器 |

## 仓库结构

```
MeetStar-Launcher/                  ← 主仓
├─ MeetStar-Launcher.slnx           解决方案（根目录）
├─ MeetStar-Launcher.Backend/       WPF 宿主（唯一的可执行工程）
│  ├─ App.xaml(.cs)                 启动装配、全局资源字典、未处理异常兜底
│  ├─ MainWindow.xaml(.cs)          窗口外壳：背板、材质、圆角、快捷键
│  ├─ Views/                        标题栏、侧栏、首页、游戏库、设置、账户抽屉、编辑器
│  ├─ ViewModels/                   MainViewModel 与命令
│  ├─ Themes/                       设计令牌、排版、控件模板、面板样式、网格底纹
│  ├─ Theming/                      调色板、强调色推导、令牌应用器
│  ├─ Controls/                     Tabler 描边图标、面板内模糊、模板部件
│  ├─ Interop/                      DWM 背板与窗口合成的 Win32 互操作
│  ├─ Services/                     业务逻辑（应用列表、进程启动、探测、封面、头像、账户客户端）
│  ├─ Models/                       LauncherApp 与外观设置
│  ├─ Resources/Strings/            .resx 文案（zh 默认 + en）
│  ├─ Serialization/                System.Text.Json 源生成上下文
│  └─ Assets/                       图标、字标、游戏封面（EmbeddedResource）
├─ MeetStar-Launcher.Accounts/      子模块：账户模块（私有仓，缺席时降级）
├─ scripts/                         构建、版本戳、文案生成、封面烘焙
├─ Directory.Build.props            共享分析器/编译设置
└─ .editorconfig                    代码风格规范
```

## 开发

```bash
# 账户子模块为私有仓，无权限时不要用 --recursive
git clone https://github.com/MeetStar-System/MeetStar-Launcher.git
dotnet build MeetStar-Launcher.slnx

# 起 Debug 宿主（会先跑版本戳）
powershell -File scripts/dev.ps1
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

### 账户模块（子模块，私有）

Paradox 账户（登录、会话续期、资料、三方绑定、注册、订阅、EULA）的**全部实现**位于
私有子模块 `MeetStar-Launcher.Accounts/`，本仓库不保留任何账户逻辑——协议、数据形状、
`account.*` 处理器与错误码都在子模块内。宿主只按「方法名 → 处理器」表把它挂到
`AccountClient` 上。

```bash
git submodule update --init MeetStar-Launcher.Accounts   # 需要私有仓访问权限
dotnet build MeetStar-Launcher.slnx
```

- 子模块已检出：后端条件 `ProjectReference` 生效，账户功能完整；库与测试工程都在解决方案内，
  `dotnet build/test MeetStar-Launcher.slnx` 会一并处理
- 子模块缺席（外部克隆、无凭据的 CI）：解决方案里的两个账户类目会变成悬空引用
  （`MSB3202 未找到项目文件`），因此这类环境**构建后端 csproj 而不是 slnx**；
  `Exists()` 条件让引用自动失效，界面据此展示「账户功能不可用」，其余功能不受影响
- 账户模块会随宿主一起打包（单文件 exe），子模块指针要与主仓同批提交

### 跨端改动流程

1. 账户改动 → 在子模块仓内开发、提 PR、合入
2. 回主仓：`git submodule update --remote MeetStar-Launcher.Accounts`
3. 主仓提交指针变更，触发整包构建

## 构建与发布

**主发行形态：单文件 exe、不内置运行环境、封面与图标已嵌入程序集。**

```bash
powershell -File scripts/build.ps1                 # 主发行：单文件 exe
powershell -File scripts/build.ps1 -SelfContained  # 备选：裁剪+压缩单文件，内置 .NET 运行时
```

- 主发行需目标机装有 **.NET 10 Desktop Runtime**（缺失时应用弹窗给出下载链接）
- 仅支持 Windows 10（1809+）/ 11：启动时检查系统版本，低于要求弹窗拒绝运行
- TFM 刻意不带 SDK 版本号（`net10.0-windows`）：带版本号会打包 ~23MB 的 WinRT 投影
  （`Microsoft.Windows.SDK.NET.dll`），应用不使用 WinRT API，无需承担
- 体积优化：System.Text.Json 源生成（`Serialization/AppJsonContext`），反射序列化已全部移除
- 游戏封面以 `EmbeddedResource` 嵌入（`Assets/covers/*.jpg`，LogicalName `covers\*`）：
  需要能被 `GetManifestResourceNames()` 枚举，WPF 的 `Resource` 只能按 pack URI 点名取

安装器（Inno Setup / MSIX）后续按需引入。

## 版本与发布

版本号不手工维护：GitVersion 7 从 Git 提交历史算出 SemVer（规则在根目录 `GitVersion.yml`），
`scripts/version.ps1` 把结果写成 `build/version.g.props`，由后端 csproj 导入为
`Version` / `AssemblyVersion` / `FileVersion` / `InformationalVersion`。

`build/` 在 `.gitignore` 内。`scripts/build.ps1`、`scripts/dev.ps1` 与 CI 都会先跑该脚本；
绕过它们直接 `dotnet build` 时程序集版本退回 SDK 默认值。

规则（workflow `GitHubFlow/v1`，tag 前缀 `v`/`V`，`next-version: 0.1.0`）：

- 无 tag：版本即 `next-version`（当前 `0.1.0`）
- 普通提交：Patch +1；提交信息含 `+semver: minor` / `+semver: major` 时按级提升（已在临时仓库实测 `0.2.0` → `1.0.0`）
- 发布：在 `main` 打 `vX.Y.Z`，该 tag 上的构建版本与 tag 完全一致
- 预发布后缀不进版本号：tag `v0.3.0-beta.1` 算出的版本是 `0.3.0`（实测），
  需要区分预发布时靠 tag 命名与发布说明标记

设置页「版本」行显示版本号、提交号、提交日期，工作区有未提交改动时额外标注，
用于确认手上这个 exe 对应的代码位置。变更记录见 `CHANGELOG.md`。

## 多语言

界面语言跟随系统区域（中文 → `zh-CN`，其余 → `en-US`），用户可在设置里切换，
选择存进 `appearance.json`，切换立即生效。

- 文案源：`MeetStar-Launcher.Backend/Resources/Strings/Strings.resx`（默认中文）与
  `Strings.en.resx`，两份 key 必须一致
- 强类型访问器由 `scripts/gen-strings.mjs` 从 `.resx` 生成（`Resources/Strings.g.cs`）：带
  `{0}` 位置占位符的条目生成方法而不是属性，成对的 `_One`/`_Other` 生成带 `count` 的复数方法
- **复数是跨语言并集**：某个 key 只要在任一语言里是复数形式，两份 `.resx` 都按
  `_One`/`_Other` 生成，否则单档语言会取到另一档的文案
- 文案一律用语义 key（`Sidebar_Home`、`Account_Fields_Email`），源码不保留面向用户的字面量

## 游戏封面

游戏库页的封面是构建前就烘焙好的静态资源，不在运行时裁剪：

```powershell
# 素材目录里每个游戏一个子文件夹，封面文件名以 -ArtSuffix 结尾
./scripts/prepare-covers.ps1 -Source 'D:\art' -ArtSuffix '_showcase'
```

脚本输出 240x360 JPEG（quality 80）到 `MeetStar-Launcher.Backend/Assets/covers/`，
单张 14–19 KB。竖版原图直接等比缩放；横版原图会先做一张低通放大的背景
再叠上清晰图，因此卡片永远是 2:3，横版作品也不会被裁掉主体。

- 文件名 = 标题的 slug（小写、非字母数字折成 `-`）。`Services/CoverService.cs` 用同一套规则匹配，
  改规则要两边一起改。
- 文案型后缀在调用时传入而不是写进脚本：Windows PowerShell 5.1 读无 BOM 的 `.ps1` 会按 ANSI
  解码，脚本里不能出现非 ASCII 字符。
- 新增作品：把图放进素材目录重跑脚本即可，不需要改代码；缺封面的游戏退回首字母徽标。

## 窗口形态

无边框窗口：原生标题栏由 `WindowStyle=None` + `WindowChrome(CaptionHeight=0)` 剥离，
标题栏、窗口按钮与拖拽区域全部自绘，缩放与系统贴靠由 DWM 提供（`ResizeBorderThickness=8`）。

「真透明 / 不透明」两档在设置页切换，构建时选择不了：

| 档位 | 实现 | 代价 |
|---|---|---|
| 真透明 | `AllowsTransparency=true` + `SetWindowCompositionAttribute(ACCENT_ENABLE_ACRYLICBLURBEHIND)` | 桌面内容透出并被模糊；分层窗口关闭 ClearType，小字转为灰度抗锯齿 |
| 不透明 | 本进程内绘制底图（网格或图片）+ DWM 圆角与描边 | 文字保持锐利；桌面内容不参与 |

材质三档（亚克力 / 磨砂 / 实体）决定面板底色浓度与模糊半径。面板内模糊由
`Controls/BackdropBlur.cs` 实现：把下层内容作为 `VisualBrush` 填进模糊层，按
`BlurRadius × 1.5` 外扩取邻域，再用 `ClipToBounds` 裁回面板尺寸——不外扩会在面板
四周采到透明底，出现发暗的边缘圈。

## 配置存储

全部落在 `%LOCALAPPDATA%\MeetStar-Launcher\`：

| 文件 | 内容 |
|---|---|
| `config.json` | 应用列表（`LauncherApp[]`，字段 camelCase：`name`、`executablePath`、`arguments?`、`workingDirectory?`、`iconPath?`）；首次运行自动创建空数组 |
| `appearance.json` | 主题、窗口材质、强调色、背景档位与浓度、首页文案、启动时扫描开关 |
| `logs\host.log` | 运行日志（INFO/WARN/ERROR），诊断用 |

解析失败的配置按「首次缺文件」处理并回落到默认值，不让损坏的数据挡住启动。

## 约定

- 提交信息遵循 Conventional Commits（`feat:` / `fix:` / `chore:` / `docs:` …）
- C# 代码风格由 `.editorconfig` 约束，构建时强制执行（`EnforceCodeStyleInBuild`）
- 零渐变：界面不使用任何 `LinearGradientBrush` / CSS 渐变语法，层次靠底色浓度与描边表达；唯一例外是首页底部暗角（`MainWindow.RefreshScrims`），遮罩需要溶进壁纸，硬边会把画面与按钮割开
- 账户逻辑一律写进 `MeetStar-Launcher.Accounts/` 子模块，主仓不新增账户相关代码
  （唯一例外是装配模块方法表的那几行，受 `MEETSTAR_ACCOUNTS` 条件编译保护）

## License

MIT
