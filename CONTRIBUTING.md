# 参与 MeetStar Launcher 开发

使用 `git clone --recurse-submodules` 检出项目。已有检出可运行 `git submodule update --init --recursive` 获取下载器。主仓代码按 [GPL-3.0-only](LICENSE) 发布。

## 本地开发

安装 rustup、Tauri 2 CLI、平台构建依赖、Node.js 24 和 pnpm 12.8.1。rustup 读取根目录的 `rust-toolchain.toml`。升级 Rust 时同步检查 `clippy.toml` 的最低版本。

在根目录执行以下命令。前端单独维护依赖和锁文件。

```bash
pnpm --dir MeetStar-Launcher.Frontend install --frozen-lockfile
pnpm run dev
```

仅调试浏览器页面时使用 `pnpm run dev:web`。桌面版参数会传给 Tauri，例如 `pnpm run dev --no-watch`。

## 提交前检查

按[项目规范](AGENTS.md)选择检查范围。前端在 `MeetStar-Launcher.Frontend/` 运行 `pnpm lint`、`pnpm format:check`、`pnpm test` 和 `pnpm build`。构建包括 TypeScript 类型检查。

宿主构建和测试命令见[开发文档](docs/development.md#构建与验证)。在仓库根目录运行静态检查。拼写和依赖检查需要安装 typos-cli 与 cargo-deny，版本见[仓库检查工作流](.github/workflows/repo-check.yml)。

```bash
cargo clippy --locked --no-default-features --all-targets --manifest-path src-tauri/Cargo.toml -- -W clippy::dbg_macro
typos
cargo deny --manifest-path src-tauri/Cargo.toml --config deny.toml check
```

CI 将前端格式差异和依赖公告列为非阻断报告。新增依赖时检查许可证、来源、重复版本和安全公告。账户配置保留在本机构建环境，提交和日志中不得包含真实映射值。

按主题提交，使用 `type(scope): summary` 格式。合并请求写明变更原因、验证结果与未验证的平台。变更用户界面时附上对应场景截图。
