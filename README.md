<div align="center">

<img src="./src-tauri/icons/icon.png" width="96" height="96" alt="MeetStar Launcher" />

# MeetStar-Launcher

**MSL启动器 —— 把你的 Paradox 游戏收拢到一个地方**

[![License: GPL-3.0-only](https://img.shields.io/badge/License-GPL--3.0--only-blue?style=flat-square)](./LICENSE)
[![Platform](https://img.shields.io/badge/%E5%B9%B3%E5%8F%B0-Windows%20%7C%20macOS-64748b?style=flat-square)](https://github.com/MeetStar-System/MeetStar-Launcher)

</div>

---

> MSL启动器是独立的第三方桌面启动器，与 Paradox Interactive 及其关联公司没有关联，也未获得其授权或认可。Paradox 是 Paradox Interactive AB 的商标。

---

## 关于 MSL启动器

**MSL启动器（MeetStar-Launcher）** 是一款用于管理并启动 Paradox 游戏的桌面应用。它会扫描本机已安装的游戏并整理成游戏库；你可以自定义外观、登录 Paradox 账户，并从一处启动游戏。支持 Windows 与 macOS。

---

## 功能

- **游戏库**：自动扫描 Steam 库中已安装的 Paradox 游戏，也可以手动添加
- **Mod 管理**：HOI4 本地模组和 Steam 创意工坊扫描、整合包编辑、加载顺序与整合包启动
- **一键启动**：为游戏设置可执行文件路径与参数，启动器保存启动记录
- **个性外观**：明暗主题、窗口材质、强调色与本地背景图片
- **Paradox 账户**：登录、注册、资料与三方绑定、订阅与 EULA 查看
- **游戏封面**：自动匹配封面，缺封面时用游戏名首字代替
- **多语言**：中文与英文
- **文件下载**：并发分段、断点续传、校验与进度反馈
- **WASM 插件**：双击或应用内选择 `.mslplugin` 插件包，安装前逐项确认权限（联网、读取粘贴板、文件读写、事件订阅与发布）与订阅主题；安装后由宿主沙箱按授权表运行，插件可订阅总线事件、发布事件并调用联网与系统能力
- **运行日志**：应用内查看分级日志，支持搜索与级别过滤

---

## 快速开始

项目尚未发布安装包，当前可以从源码运行：

1. 克隆仓库：`git clone --recurse-submodules https://github.com/MeetStar-System/MeetStar-Launcher.git`
2. 按下方「从源码运行」完成构建并启动
3. 打开「设置 → 游戏 → 扫描本机游戏」，让启动器找到已安装的 Paradox 游戏
4. 在「游戏库」中选中游戏，点击「启动游戏」

启动的 exe 与参数由你填写。HOI4 的整合包启动会在游戏用户数据目录生成模组加载配置，并备份原配置。

在启动器的启动命令或快捷方式目标末尾加上 `--splash-duration-ms 3000`，可让主窗口内的网页加载页至少显示 3 秒。默认在首屏就绪、名称显示完整后进入首页。重启时会恢复上次选中的游戏。点击侧栏首页入口可清除选择，下次启动时显示欢迎页。

## 遇到问题或有建议？

在 [GitHub Issues](https://github.com/MeetStar-System/MeetStar-Launcher/issues) 反馈时，请说明遇到的问题、之前的操作，并按需附上截图；提交前遮住账号等个人信息。

---

## 参与贡献

欢迎完善代码、文档与翻译。开发规范见 [AGENTS.md](./AGENTS.md)，架构与开发说明见[项目文档](./docs/README.md)。

### 从源码运行

需要 Rust + Tauri 2 环境，以及 Node.js 与 pnpm：

```bash
git clone --recurse-submodules https://github.com/MeetStar-System/MeetStar-Launcher.git
cd MeetStar-Launcher
pnpm --dir MeetStar-Launcher.Frontend install --frozen-lockfile
pnpm run dev
```

仅调试浏览器前端时，在根目录运行 `pnpm run dev:web`。桌面开发服务从 5173 起使用第一个可用端口，桌面窗口会连接到该端口。

官方安装包包含账户登录。从公开源码构建时，开发版本可在缺少账户配置的环境运行。账户构建说明见[开发文档](./docs/development.md#构建与验证)。

安装器（NSIS）与便携版（单 exe）分别用 `cargo tauri build` 与 `cargo tauri build --no-bundle` 构建，产物在 `src-tauri/target/release/` 与 `src-tauri/target/release/bundle/`。

下载器位于子模块，缺席时可以构建不含下载功能的版本；构建命令见[开发说明](./docs/development.md)。

---

## 许可证

本仓库采用 [GNU 通用公共许可证第 3 版（GPL-3.0-only）](./LICENSE)。

<div align="center">

**MSL启动器 · MeetStar-Launcher**

</div>
