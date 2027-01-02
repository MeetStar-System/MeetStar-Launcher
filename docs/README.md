# 项目文档

主仓新增的项目文档统一存放在根目录 `docs/` 下，本文件是该目录的索引。仓库根目录保留四个入口文件：
`README.md`（面向用户的介绍与快速开始）、`CHANGELOG.md`（版本变更记录）、
`AGENTS.md`（项目规范与协作约束）、`LICENSE`（许可证）。

## 文档索引

| 文件 | 内容 |
|---|---|
| [启动前检查与内存优化](launch-health-plan.md) | 启动检查范围、模组分析与横幅缓存预算 |
| [任务中心与模组文件监测实施方案](task-events-plan.md) | 下载进度、安装结果和模组目录变化 |
| [诊断中心与游戏实例实施方案](diagnostics-instances-plan.md) | 错误定位、报告脱敏、实例迁移和目录隔离 |
| [启动任务与游戏进程实施方案](launch-tasks-plan.md) | 启动调度、外部进程、退出诊断与任务中心 |
| [运行状态与通知实施方案](runtime-status-plan.md) | Steam 监测、游戏进程事件与通知去重 |
| [平台协议读取与外链](platform-agreement-plan.md) | 账户协议加载失败后的阅读入口与验证 |
| [调试浮窗与模组管理实施方案](visual-unification-plan.md) | 调试入口、列表操作、批量管理与动效验收 |
| [游戏记录与启动提醒](game-session-plan.md) | 后台计时、Steam 成就、通知位置与弹窗布局方案 |
| [窗口关闭与托盘方案](tray-plan.md) | 关闭选择、后台资源管理与发布体积验证 |
| [saves-dlc-plan.md](saves-dlc-plan.md) | 存档页面、续玩适配与 DLC 管理实施方案 |
| [Steamworks 进程隔离](steam-process.md) | Windows 工坊与账号绑定的进程边界 |
| [使用与登录确认](consent.md) | 首次使用、账号协议与版本更新 |
| [MSL 启动器设置方案](launcher-settings.md) | 即时保存、官方配置共用开关、独立配置初始化与启动验证 |
| [逐游戏设置方案](game-preferences.md) | 设置页入口、逐项共用与独立参数验证 |
| [卡片动效方案](card-motion-plan.md) | 游戏库、启动记录与创意工坊卡片的动效设计和验收 |
| [界面动效规范](interface-motion.md) | 控件反馈、卡片增删、页面转场、倍速与验收 |
| [界面动效设置方案](motion-preference.md) | 历史三档偏好设计，现行倍速见界面动效规范 |
| [前端目录整理方案](frontend-structure.md) | 文件归属、迁移顺序与回归检查 |
| [App.tsx 状态拆分方案](app-state-refactor-plan.md) | 外观 state 合并、Context 化与按职责抽 hook 的分步方案 |
| [启动器日志管理方案](log-management.md) | 每日归档、管理入口与实时查看的实施和验收 |
| [主窗口与圆角方案](window-frame.md) | 窗体模式、圆角范围与桌面验收 |
| [Steam 游戏资讯方案](steam-news.md) | 游戏主页资讯来源、布局与验证 |
| [Steam 游戏小图标方案](steam-game-icons.md) | 侧栏、最近游玩和公告图标的读取与回退 |
| [游戏进程与启动入口](launch-process.md) | 防重复启动的范围、宿主契约与验证步骤 |
| [模组与下载页面改版方案](mods-downloads.md) | [交互原型](mods-downloads.html) 与验收步骤 |
| [README.md](../README.md) | 面向用户的介绍：关于、功能、快速开始、参与贡献 |
| [CHANGELOG.md](../CHANGELOG.md) | 用户可见的变更历史与版本规则 |
| [AGENTS.md](../AGENTS.md) | 项目规范：变更流程、代码风格、注释、文档纪律、分层边界 |
| [development.md](development.md) | 开发说明：技术栈、仓库结构、构建、配置存储、工程约定 |
| [mod-improvement-plan.md](mod-improvement-plan.md) | 模组管理改进提案，含上游源码对照、安装预检、清单更新和冲突分析 |
| [mods-layout-plan.md](mods-layout-plan.md) | 模组分组、详情抽屉、整合包编辑和当前加载顺序的实施方案 |
| [steam-workshop-plan.md](steam-workshop-plan.md) | 启动器内的 Steam 工坊搜索、订阅与安装状态方案 |
| [transparent-game-background-plan.md](transparent-game-background-plan.md) | 透明档游戏背景开关与图层浓度实施方案 |
| [startup-release-channels-plan.md](startup-release-channels-plan.md) | 发布渠道、调试模式与首页入场实施方案 |
| [网页启动页与重启落点方案](web-startup-plan.md) | 主窗口加载阶段、首屏交接与分区恢复策略 |
| [MeetStar-Launcher.Downloader/README.md](../MeetStar-Launcher.Downloader/README.md) | 下载器子模块说明：职责边界、目录、落盘布局与构建验证 |
| [plugin-system-plan.md](plugin-system-plan.md) | WASM 插件系统与总线化改造实施计划（方案 C，两期，含补齐验收口径） |
| [scripts/example-plugin/README.md](../scripts/example-plugin/README.md) | `wasm32-wasip1` 示例插件源码与构建方式 |

## 新增文档

新增项目文档写入本目录，并在上表登记一行。文档内容遵守 `AGENTS.md` 第 6 节的文档纪律。
