# 决策记录

## 2026-12-20 背景系统五问题修复（透明度接线 / 材质解耦 / 路由持久化 / 游戏背景简化）

### 根因
1. 透明档无透明度选项：宿主 `AppearanceSettings.background_opacity`（models.rs:50）早已预留 0–100 档位，前端 syncAppearance/setBackground 未接线，设置页无控件。
2. 材质影响背景：三处渗入——`WALLPAPER_TREATMENTS[material]` 把材质 blur/饱和叠加进背景图（App.tsx 旧 96-100）；`.backdrop-page-shade` 的 `backdrop-filter: blur(var(--pane-blur))` 用了材质作用域令牌（main.css 旧 193）；`--wallpaper-grain` 定义在 `html[data-material=…]` 作用域（tokens.css 旧 185/194/203）。
3. 路由无持久化：viewHistory 仅内存 state（App.tsx 旧 226）。
4+5. 无壁纸时铺游戏背景且模糊层混乱：hero 回退链（heroImage ?? gameCover）是有意设计但不可关；视觉混乱来自五层叠加（ambient 模糊层 + is-hero::before 构图带双 mask + shade + edge 左缘虚化 + page-shade）。

### 修复方案（用户已拍板「保留游戏背景但去遮罩」）
- 透明度接线：wallpaper.ts `BackgroundSettings` 增 `opacity`（0–100，默认 50）→ App.tsx sync/set 接 `backgroundOpacity` → 设置页透明档渲染「不透明度」滑杆 → 新 `.surface-veil` 独立层按 `background.opacity/100` 叠画布色（backdrop 在 none 档不渲染，veil 独立生效）。
- 材质解耦：删 `WALLPAPER_TREATMENTS`，背景图 blur/饱和改固定值 `WALLPAPER_BLUR=6 / WALLPAPER_SATURATION=1.16`；`backdrop-page-shade` 模糊固定 16px；`--wallpaper-grain` 挪到 `:root`（跟主题不跟材质）。材质继续只作用于 pane/pop 表面。
- 游戏背景简化：删 `backdrop-wallpaper-ambient` / `is-hero::before` 双 mask / `backdrop-edge` 三层，只留单层 `.backdrop-wallpaper`；游戏图 dim=0（无遮罩），封面回退保留固定 18px 模糊防拉伸图案；文字可读性交给既有 on-backdrop 白字+描边。
- 路由持久化：`meetstar.view` localStorage 键，setView/goBack 写入顶层视图，恢复时 `[library, restored]` 初始栈（mods 有守卫兜底不持久化，首页记空串）。
- Rust：`background_opacity` 默认 0→50（models.rs Default）；docs/development.md 配置存储登记。

### 验证
- 前端：typecheck 通过；vitest 27 文件 152 用例全过（含新增路由持久化回归用例「重启后回到上次停留的页面，回首页后清空记录」）；eslint 通过；触碰文件内容级 prettier 0 差异（wallpaper.ts/theme.ts 等剩余 --check 失败为仓库存量 CRLF 行尾基线，56+ 处，不跑 --write 防止污染多主题工作树）。
- Rust：cargo test 139 passed 1 ignored（实机 Steam 测试）；cargo fmt --check 干净；clippy 两条警告在 commands/app.rs:38 与 domain/account/api.rs:204（存量，非本次触碰文件）。
- 实机走查（pw-browser + 5173 dev + ?mock=1，1440×900）：
  - 透明档 veil 实测 opacity 0.5（默认 50%），滑杆拖到 0 → veil 0、拖到 100 → veil 1；
  - 材质三档切换：grain 恒 0.065、背景图 filter 恒 blur(18px) saturate(1.16)，仅 --pane-blur 32/0/16 变化；
  - hero 背景单层无遮罩（wallpaperLayers=1、dim=0），文字白字描边可读（截图 .dsh-shots/wt-2-hero.png）；
  - 游戏库页 reload 后停留原页，Escape 回首页后 view 键清空。
- 遗留：真实壁纸（IndexedDB 图片档）与桌面端窗口透明组合未在实机 Tauri 环境验证（mock 无壁纸命令）；实测后如观感需调，veil 色值在 main.css `.surface-veil`。

### 并发提示
实施期间发现另一会话在并发编辑 App.tsx（game-tips 小费功能，15:18-15:20 写入），本次改动已核对全部存活；提交时按主题拆分（背景修复 / 小费功能分开），禁词自查通过（git grep -Ff 词表 0 输出）。
