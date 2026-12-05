# MeetStar-Launcher

MeetStar 桌面启动器 —— Rust + Tauri 2 宿主：全部后端能力（进程启动、游戏探测、配置读写、封面与 Steam 美术资源、账户装配）在 `src-tauri/` 的 Rust 服务层，界面用 WebView 承载，前端为 React 19 + radix-ui（`MeetStar-Launcher.Frontend/`）。目标平台：Windows 与 macOS。

## 技术栈

| 层 | 技术 |
|---|---|
| 界面 | WebView（Windows: WebView2 / macOS: WKWebView），前端 React 19 + radix-ui + Tailwind CSS 4 |
| 宿主能力 | Rust + Tauri 2：`src-tauri/`（配置、进程启动、Paradox 探测、Steam 库、封面、hero 图、Cravatar 头像） |
| 原生对话框 | tauri-plugin-dialog |
| 账户 | 私有子模块 `MeetStar-Launcher.Accounts/`（本仓库不含账户逻辑），Rust 实现经装配壳 `src-tauri/account-bridge` 编译期接入；按「方法名 → 处理器」表装配 |
| 多语言 | 前端语言包 |

### 平台范围

仅 Windows 10 (1809+) / 11 与 macOS。Linux 不在支持范围内：
`config.rs` / `steam.rs` 的非 Windows/macOS 分支直接 `compile_error!`，防止误编译出半支持的目标。

## 仓库结构

```
MeetStar-Launcher/                  ← 主仓
├─ src-tauri/                       Rust + Tauri 2 宿主（唯一的可执行工程）
│  ├─ Cargo.toml                    release profile 按体积调优（opt-level=s + fat LTO）
│  ├─ tauri.conf.json               窗口与打包配置（frontendDist 指向前端 dist）
│  ├─ icons/icon.ico                应用图标（Windows 资源段）
│  ├─ account-bridge/               账户装配壳：feature 开时编译期包含子模块 Rust 实现
│  └─ src/
│     ├─ main.rs                    Builder 装配 + command 注册表 + 初始状态推送
│     ├─ commands.rs                命令层：前端唯一调用面 + 归一化守卫 + 账户路由 + 单测
│     ├─ config.rs                  配置持久化（%LOCALAPPDATA% / macOS Application Support）
│     ├─ library.rs                 游戏库状态权威 + 版本读取（launcher-settings.json）
│     ├─ launcher.rs                进程启动（launcher-settings.json 参数、SteamAppId、stdio 落盘）
│     ├─ detection.rs               Paradox 探测（9 精确表 + 81 标题表）
│     ├─ steam.rs                   Steam 库读取（注册表/VDF/appmanifest，零 regex 依赖）
│     ├─ covers.rs                  游戏封面（rust-embed 嵌入 covers/*.jpg，slug 匹配）
│     ├─ artwork.rs                 Steam 库 hero 图（librarycache，中文变体优先）
│     ├─ avatar.rs                  Cravatar 头像 URL（MD5 摘要）+ 本机图片读取
│     ├─ dialogs.rs                 原生文件/目录选择（tauri-plugin-dialog）
│     └─ models.rs                  数据形状（LauncherApp / AppearanceSettings / LaunchRecord）
├─ MeetStar-Launcher.Frontend/      前端（dist 由 tauri.conf.json 的 frontendDist 指向）
├─ MeetStar-Launcher.Accounts/      子模块：账户模块（私有仓，缺席时降级）
└─ scripts/                         封面烘焙、文案辅助、图标脚本
```

## 开发

```bash
# 账户子模块为私有仓，无权限时不要用 --recursive
git clone https://github.com/MeetStar-System/MeetStar-Launcher.git

cd src-tauri
cargo build --no-default-features      # 子模块缺席时按此构建；单测：cargo test --no-default-features
cargo tauri dev                        # 需要 @tauri-apps/cli（pnpm dlx tauri dev 同效）
```

### 账户模块（子模块，私有）

Paradox 账户（登录、会话续期、资料、三方绑定、注册、订阅、EULA）的**全部实现**位于
私有子模块 `MeetStar-Launcher.Accounts/`（Rust 侧在其 `bridge-rust/`），本仓库不保留
任何账户逻辑——协议、数据形状、`account.*` 处理器与错误码都在子模块内。宿主只按
「方法名 → 处理器」表把它挂到 `commands.rs` 的 `account_invoke` 装配位上（方法名全集也在那里维护）。

```bash
git submodule update --init MeetStar-Launcher.Accounts   # 需要私有仓访问权限
```

- 子模块已检出：`cargo build`（默认 feature）经 `account-bridge` 把子模块 Rust 源码
  编译期包含进来，账户功能完整可用
- 子模块缺席（外部克隆、无凭据的 CI）：`account-bridge` 壳 crate 永远可解析，
  `cargo build --no-default-features` 照常构建，`account_invoke` 报
  `ACCOUNT_UNAVAILABLE`，界面按「账户模块不可用」降级，其余功能不受影响
- 子模块指针要与主仓同批提交

### 跨端改动流程

1. 账户改动 → 在子模块仓内开发、提 PR、合入
2. 回主仓：`git submodule update --remote MeetStar-Launcher.Accounts`
3. 主仓提交指针变更，触发整包构建

## 构建与发布

```bash
cd src-tauri
cargo build --release --no-default-features   # 裸 exe
cargo tauri build                             # NSIS / DMG 安装包
```

- release profile 按体积调优：`codegen-units=1` + `lto="fat"` + `opt-level="s"` + `panic="abort"` + `strip=true`
- WebView 用系统组件（Windows: WebView2，macOS: WKWebView），不捆绑浏览器内核
- `removeUnusedCommands`（tauri ≥ 2.4）按 capability 白名单裁剪 IPC 面；该开关当前未启用，启用属构建配置变更，须先在 NSIS 构建上验证 IPC 全通再合入
- macOS 构建未验证（缺构建环境），DMG 产物以首次 macOS 构建为准

## 游戏封面

游戏库页的封面是构建前就烘焙好的静态资源，不在运行时裁剪：

```powershell
# 素材目录里每个游戏一个子文件夹，封面文件名以 -ArtSuffix 结尾
./scripts/prepare-covers.ps1 -Source 'D:\art' -ArtSuffix '_showcase'
```

脚本输出 240x360 JPEG（quality 80）到 `src-tauri/covers/`，经 rust-embed
打进二进制，单张 14–19 KB。竖版原图直接等比缩放；横版原图会先做一张低通放大的背景
再叠上清晰图，因此卡片永远是 2:3，横版作品也不会被裁掉主体。

- 文件名 = 标题的 slug（小写、非字母数字折成 `-`）。`covers.rs` 的 `slug()` 用同一套规则匹配，
  改规则要两边一起改（该函数有单测锁定行为）。
- Steam 显示名带版本后缀时先按全名找，再按冒号前的主标题找一次
  （`covers.rs` 的 `for_title`）。
- 新增作品：把图放进素材目录重跑脚本即可，不需要改代码；缺封面的游戏退回首字母徽标。

## 配置存储

全部落在 `%LOCALAPPDATA%\MeetStar-Launcher\`（macOS 为
`~/Library/Application Support/MeetStar-Launcher/`）：

| 文件 | 内容 |
|---|---|
| `config.json` | 应用列表（`LauncherApp[]`，字段 camelCase：`name`、`executablePath`、`arguments?`、`workingDirectory?`、`iconPath?`）；首次运行自动创建空数组 |
| `appearance.json` | 主题、窗口材质、强调色、背景档位与浓度、首页文案、启动时扫描开关、启动记录（≤40 条） |
| `logs\host.log` | 运行日志，诊断用（`launcher.rs` 的 `append_log` 写入） |

解析失败的配置按「首次缺文件」处理并回落到默认值，不让损坏的数据挡住启动。

## 约定

- 提交信息遵循 Conventional Commits（`feat:` / `fix:` / `chore:` / `docs:` …）
- Rust 代码风格由 `cargo fmt` 约束（CI 跑 `cargo fmt --check`）
- 命令层归一化守卫集中在 `src-tauri/src/commands.rs` 的 `normalize` 模块；
  归一化规则有单测锁定，改规则先改测试
- 零渐变：界面不使用任何 CSS 渐变语法，层次靠底色浓度与描边表达；唯一例外是首页底部暗角，遮罩需要溶进壁纸，硬边会把画面与按钮割开
- 账户逻辑一律写进 `MeetStar-Launcher.Accounts/` 子模块，主仓不新增账户相关代码
  （唯一例外是 `commands.rs` 的 `account_invoke` 装配位与 `accounts` feature 门）

## License

MIT
