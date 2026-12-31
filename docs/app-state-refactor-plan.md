# App.tsx 状态拆分方案

状态：待确认。本文只给方案与改动范围，确认后再实施。

## 现状

`App.tsx` 2162 行，承担路由、外观、游戏库、启动、账户、设置、贴士、启动动画七类职责。实测数据：

- `useState` 48 个（其中外观相关 11 个），`useEffect` 17 个。
- `SettingsView` 接收 47 个 props，`App.tsx` 内共有 188 处 JSX 属性透传。
- `App.test.tsx` 28 个用例全部通过，覆盖主题切换、背景档位、启动骨架、扫描、设置分区、模组返回等主路径。

项目规范要求「同一业务状态只有一个权威维护者」（AGENTS.md 第 10 节），外观权威在 Rust 侧 `Library.appearance`。现有代码已按这个方向写了 `hostAppearanceRef` + `persistAppearance`：各 setter 只改快照的一个字段再整份回写。但界面侧仍为每个外观字段各保留一个 `useState`，`applyAppearance` 再用 `syncAppearance` 逐一扇出，47 个 props 里的 19 个是外观字段的值与回调。

## 目标

1. 外观相关 state 从 11 个收敛为 1 个对象，与 Rust 侧 `AppearanceSettings` 同形。
2. `SettingsView` 的 props 从 47 个降到 20 个以内：外观值与回调经 Context 提供，其余 props 保持显式传递。
3. `App.tsx` 降到 1500 行以内；抽出部分各带单测。
4. 行为零变化：`App.test.tsx` 28 个用例不改一行全部通过。

## 方案

### 第一步：外观 state 合并（低风险）

新增 `appearance/useAppearance.ts`：

```ts
export interface AppearanceController {
  value: AppearanceSettings          // 单一来源，与 Rust 侧同形
  pending: boolean                   // 背景档位切换的两帧等待期
  update(patch: Partial<AppearanceSettings>): void
  preview(patch: Partial<AppearanceSettings>): void   // 滑块拖动期只改本地
  revert(): void                     // 宿主写回失败时回到上一份
}
```

内部把现有 `hostAppearanceRef`、`pendingBackgroundSave`、`persistAppearance`、`applyAppearance`、`syncAppearance` 原样迁入，对外只暴露上面四个成员。浏览器预览（`desktop === false`）时 `update` 退化为写 localStorage 首帧缓存，与当前行为一致。

`App.tsx` 删除 `theme / material / accent / background / homeCopy / sharedConfig / scanOnStart / logLevel / windowFrame / windowRadius / logRetentionDays` 11 个 `useState`，改为 `const appearance = useAppearance(desktop)` 一处。读取处 `theme` → `appearance.value.theme`。

`document.documentElement.dataset.theme` 等 DOM 副作用保留在 hook 内部，由 `useEffect` 对 `value` 监听。

### 第二步：外观 Context（中风险）

新增 `appearance/AppearanceContext.tsx`，`Provider` 放在 `LauncherApp` 顶层，值就是 `AppearanceController`。`SettingsView` 内部 `useAppearance()` 取值，删除 19 个外观 props。`SettingsView.test.tsx` 通过 `render(<AppearanceProvider initial={...}><SettingsView/></AppearanceProvider>)` 包装。

其他消费外观的页面（`HomeWelcome`、`LibraryView`、`ModsView`）同样改为读 Context。需要逐个核对它们目前是从 props 还是 `document.documentElement.dataset` 读——后者不改。

### 第三步：非外观 state 按职责抽 hook（中风险）

按现有 `app/` 目录的先例（`useHomeChrome`、`useStartupExperience`、`useStartupStage` 都是从 `App.tsx` 抽出的），继续抽：

| 新 hook | 迁出的 state | 行数预估 |
|---|---|---|
| `account/useAccountSession.ts` | `account / accountLabelSource / accountUnavailable / accountEmail / accountOpen / restoringAccount` | 120 |
| `library/useLibraryLaunch.ts` | `launching / running / launches / gameWritePending / resume` | 150 |
| `app/useTipRotation.ts` | `tipNth / tips` 与轮播 effect | 60 |

`apps / selectedName / viewHistory / modAdapters / settingsSection` 属导航与库状态，留在 `App.tsx`。

### 第四步：`motion.ts` 拆分（可选）

`motion.ts` 2126 行混合了四类：时长与缓动令牌（28–130）、GSAP 播放函数（157–680）、React hooks（741–1463）、页面切换补间（877–1200）。AGENTS.md 第 5 节规定「动效归口 `src/motion.ts`」，拆分要先改规范。建议本次不动，另开提案。

## 改动范围

| 文件 | 操作 |
|---|---|
| `appearance/useAppearance.ts` | 新增 |
| `appearance/useAppearance.test.ts` | 新增，覆盖 update / preview / revert / 浏览器降级 |
| `appearance/AppearanceContext.tsx` | 新增 |
| `App.tsx` | 删 11 个 state 与 `syncAppearance`，接入 hook 与 Provider |
| `pages/settings/SettingsView.tsx` | 删 19 个 props |
| `pages/settings/SettingsView.test.tsx` | 加 Provider 包装 |
| `docs/development.md`「前端目录」 | 登记 `appearance/` 新增职责 |
| `docs/frontend-structure.md` | 追加本方案为 C 项并标注已实施 |

不涉及 Rust 侧、IPC 契约、错误码、事件名。

## 验证

每一步独立提交，每步之后：

1. `pnpm typecheck && pnpm lint && pnpm test` 全绿，`App.test.tsx` 28 个用例不改。
2. `pnpm build` 后对比 `dist/assets/index-*.js` 大小，变化幅度在 ±2 KB 内。
3. 桌面应用实测（按 AGENTS.md 第 8 节）：浅色与深色下切换主题、材质、强调色、背景档位、圆角、日志级别；拖动圆角滑块时预览值即时生效、松手后落盘；断开宿主（`desktop=false`）时设置页仍可操作且重启后保留。

## 风险与回滚

- 第二步改 `SettingsView` 的 props 契约，若有外部调用方（当前只有 `App.tsx`）会编译失败，typecheck 直接暴露。
- 每步一个提交，回滚按提交粒度。
- 并行任务：`App.tsx` 当前有存档/成就功能的未提交改动，本方案必须在那个任务落库后再开工，避免同一文件双线编辑。
