# 卡片动效丰富化实施方案

状态：待用户确认 · 2027-01-01
范围：卡片类视图（LibraryView 游戏卡、RecentCard 历史卡、SteamWorkshop 创意工坊卡）。
不涉及：页面转场、弹窗、抽屉、设置页等既有动效。

## 约束（来自 AGENTS.md 与现有规范）

1. 动效归口 `MeetStar-Launcher.Frontend/src/motion.ts`：入场/出场与布局补间走 `playEnter` / `playExit` / `playStaggerEnter` 等；新增 GSAP 补间一律进 motion.ts，组件内只调用。
2. hover、press 等 micro-transition 留在 CSS，时长与缓动读 `styles/tokens.css` 的 `--dur-*` / `--ease-*`；组件内不写时序常量，不新增生命周期类 `@keyframes`。
3. 界面不使用渐变；颜色只用唯一强调色 `--accent`。
4. 减少动效模式（`prefers-reduced-motion` 与 `data-motion-off`、速度倍率）必须同步生效——CSS 走令牌即自动降级，GSAP 部分经 motion.ts 现有降级路径。

## 改动清单

### A. 纯 CSS micro-transition（无组件改动）

A1 按压反馈：`.col-card:active .col-art`、`.workshop-card:active` → `scale(0.98)`，时长 `--dur-press`（80ms）。
A2 hover 亮度反馈：`.col-card:hover .col-art { filter: brightness(1.06) }`，压下时 `brightness(0.96)`；workshop 卡同理。过渡属性由现 transform/box-shadow 扩展 filter。
A3 阴影层次：hover 阴影从单档改为「近影 + 远影」两档叠加（tokens.css 新增 `--shadow-card-hover`，数值直接写在令牌里），不引入渐变。

### B. 卡内元素浮现（组件 + CSS）

B1 LibraryView 游戏卡：悬停/键盘聚焦时，封面底部浮出运行状态条（运行中徽标或"未运行"留白不做）与启动按钮浮现。实现：`.col-card` 加 `group` 语义类，按钮 `opacity: 0; transform: translateY(6px)`，`:hover, :focus-within` 时浮现；时长 `--dur-fast`。
B2 SteamWorkshop 卡：现有 `.workshop-choice` 的 hover 语义保留，把浮现动画补齐 `--dur-fast` + `--ease`（当前无过渡声明）。

### C. 生命周期动效（motion.ts + 组件调用）

C1 卡片网格入场：LibraryView 首次加载与切换游戏库时，卡片网格 `playStaggerEnter`（已有 API，逐步浮现，间隔约 30ms，读 `--dur-enter`）。
C2 忙碌态形变：启动中/安装中的卡片经 motion.ts 新增 `playCardBusy(card, busy)` —— busy 进入时 `scale(0.96)` + 整卡亮度压暗（GSAP 补间，含 `will-change` 清理）；恢复时反向。调用点：RecentCard 启动流程、SteamWorkshop 安装队列项。
C3 数字反馈：库数量徽标用 `playCountUp`（已有 API）衔接刷新。

### D. 令牌新增（styles/tokens.css）

`--shadow-card-hover`（两档阴影）；不新增 dur/ease 令牌，全部复用现有档位。

## 文件清单

- `MeetStar-Launcher.Frontend/src/pages/library/LibraryView.css` / `.tsx`
- `MeetStar-Launcher.Frontend/src/pages/home/RecentCard.tsx`
- `MeetStar-Launcher.Frontend/src/pages/mods/SteamWorkshop.css` / `.tsx`
- `MeetStar-Launcher.Frontend/src/motion.ts`（新增 `playCardBusy`）
- `MeetStar-Launcher.Frontend/src/styles/tokens.css`

## 验证计划

1. `pnpm -C MeetStar-Launcher.Frontend test`（含 motion.smoke.test.tsx）。
2. 生产构建后浏览器验收：浅色/深色主题 × 正常/减少动效模式 × 速度倍率 0/1/2，逐卡核对 hover、active、focus-within、忙碌态、入场 stagger 的实际时长与结束状态。
3. 检查 `prefers-reduced-motion` 下 CSS 降级为 1ms、GSAP 部分被跳过。

## 风险

- App.tsx / motion.ts / main.css 存在用户在途未提交改动（动效/视觉主题），本次改动文件与它们部分重叠（motion.ts）。开工前先核对工作区状态，提交时按主题分离，不混入在途主题改动。
- filter 过渡在低性能集显机器上有掉帧风险：亮度补间只在 hover 短暂窗口出现，且同时变更的属性已收窄；验收时在实机确认流畅度，异常则去掉 A2 的 filter、保留阴影与位移。
