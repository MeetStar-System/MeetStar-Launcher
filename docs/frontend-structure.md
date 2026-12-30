# 前端目录整理方案

范围为 `MeetStar-Launcher.Frontend/src/`。保留 React 入口、公共 API、IPC、页面路由、配置键、动效和样式加载顺序。测试与实现一起移动，保留文件名，避免把重命名和目录迁移混在一起。

## 方案选择

- **A 目录整理（推荐）**。只迁移现有模块和更新引用。可以独立检查文件归属，保留 `App.tsx` 中的首页视图。
- **B 目录整理及首页拆分**。完成 A 后，将首页独立展示组件迁出 `App.tsx`。首页代码更集中，需要额外核对组件挂载、焦点与动画。

## 目录归属

| 目标位置 | 文件与边界 |
|---|---|
| `src/` | 保留 main、App、types、motion、format、vite-env 和 Vite 直接引用的 releaseChannel 及对应测试 |
| `app/` | useStartupExperience、useHomeChrome、resize-jelly，负责启动与窗口行为 |
| `appearance/` | appearance、theme、wallpaper，保持现有设置来源 |
| `games/` | game-covers、game-version、selected-game、artwork，供首页与游戏库等调用 |
| `pages/home/` | game-intros、game-tips、homeGreeting，集中首页专用内容 |
| `i18n/` | content-locale、home-copy，供首页和设置共同使用 |
| `pages/settings/logs/` | LogManagement、LogView、样式及测试 |
| `pages/settings/about/` | AboutMascots、mascotEvents、mascotMotion 及配套样式、声明和测试 |
| `components/`、`components/ui/` | 将 components/css 下的八份样式移到对应组件旁，保留 styles 下的全局样式和公共控件样式 |
| `account/` | avatar、md5 供 App、Avatar 和账户页使用，避免与 UI 组件 Avatar 的导入路径发生大小写冲突 |
| `pages/account/` | countries 仅由账户页使用 |

## 实施顺序与验收

1. 先在 [开发文档](development.md) 的仓库结构和前端边界章节登记确认后的目录，核对构建脚本、测试 mock、静态资源相对路径和文档引用。
2. 分批迁移组件样式、设置子目录、根目录模块。逐批更新静态与动态导入，保持 CSS 导入顺序、资源生成入口和模块依赖方向。检查 Git 差异，避免无关换行变化。
3. 选择 B 时，另行提取 RecentCard、SteamNews 及其子视图、HomeWelcome 和 HomeMark 相关展示组件到 `pages/home/`。保留 App 的导航、事件订阅、状态所有权和视图切换逻辑，维持原有 DOM 层级与 key。
4. 在前端目录运行 `pnpm typecheck`、`pnpm test`、`pnpm lint`、`pnpm build`，对改动文件检查格式。检查旧路径、失效链接、禁用词及 Git 状态。
5. 浏览器核对首页、游戏库、设置、日志和关于页，检查深浅主题、窄窗口、侧栏悬停、页面切换和减少动效模式。若涉及原生启动或 IPC 行为，在桌面端核对对应场景。按主题本地提交，记录未验证项。
