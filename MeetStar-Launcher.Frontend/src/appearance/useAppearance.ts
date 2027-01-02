import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AppearanceSettings } from '../types'
import { applyAccent, readAccent, writeAccent } from './appearance'
import {
  normalizeBackground,
  readBackground,
  writeBackground,
  type BackgroundSettings,
} from './wallpaper'
import { clearHomeCopy, normalizeHomeCopy, readHomeCopy, writeHomeCopy } from '../i18n/home-copy'
import type { HomeCopy } from '../i18n/home-copy'
import { saveAppearance } from '../api/bridge'
import { revealAppearance } from '../motion'

// ---------- 本地类型（从 App.tsx 原样迁入，接线后 App.tsx 改从本模块导入） ----------

export type Theme = 'light' | 'dark'
export type Material = 'acrylic' | 'frosted' | 'solid'

const THEME_KEY = 'meetstar.theme'
const SCAN_ON_START_KEY = 'meetstar.scanOnStart'

export function normalizeMaterial(value: unknown): Material {
  return value === 'frosted' || value === 'solid' ? value : 'acrylic'
}

function readScanOnStart(): boolean {
  try {
    return localStorage.getItem(SCAN_ON_START_KEY) !== '0'
  } catch {
    return true
  }
}

export interface AppearanceController {
  /** 各外观字段的当前值 */
  theme: Theme
  material: Material
  accent: string
  background: BackgroundSettings
  homeCopy: HomeCopy
  scanOnStart: boolean
  logLevel: string
  windowFrame: AppearanceSettings['windowFrame']
  windowRadius: number
  logRetentionDays: number
  /** 与「官方/独立配置共用」开关同源的派生值 */
  sharedConfig: boolean
  /** 背景档位切换的两帧等待期，期间宿主回写被并进 pending */
  pendingBackground: boolean
  /** 铺进本地 state 后整份回写宿主；浏览器预览只走前半段 */
  update(patch: Partial<AppearanceSettings>): void
  /** 预览路径：只改本地 accent/background，不发起 IPC（滑块拖动、取色器预览） */
  preview(patch: Partial<AppearanceSettings>): void
  /** 宿主写回失败时回滚到上一份快照 */
  revert(): void
  setTheme(value: Theme): void
  setAccent(value: string): void
  setBackground(value: BackgroundSettings): void
  setHomeCopy(patch: Partial<HomeCopy>): void
  resetHomeCopy(): void
  setScanOnStart(value: boolean): void
  setLogLevel(value: string): void
  /** 主题切换揭示动画包装（标题栏按钮、设置页共用） */
  setThemeFromControl(value: Theme, origin: HTMLElement): void
  setMaterialFromControl(value: Material, origin: HTMLElement): void
  /** 首次拉取与 appearance.changed 事件都走这里 */
  applyHost(appearance: AppearanceSettings): void
  /** 宿主快照是否已就绪 */
  hasHostSnapshot(): boolean
}

/**
 * 外观状态的唯一前端维护者：宿主 AppearanceSettings 的本地投影。
 *
 * - 写回：update 铺进本地 state，宿主快照就绪时整份 saveAppearance，
 *   宿主归一化后经 appearance.changed 回流到 applyHost；失败回滚对应字段。
 * - 预览：preview 只改本地，等 onChange 才真正 update。
 * - 浏览器预览（desktop=false）：无宿主快照时不发起 IPC，
 *   本地 state 与 localStorage 首帧缓存照常生效。
 * - DOM 副作用（dataset.theme / dataset.material / applyAccent）在 effect
 *   中跟随 state，与迁出前行为一致。
 * - 背景档位从「无」切到其他档时延迟两帧再写宿主，先让 WebView 绘制
 *   不透明画布，避免桌面短暂透出（原 App.tsx 的 pendingBackgroundSave）。
 */
export function useAppearance(desktop: boolean, t: (key: string) => string): AppearanceController {
  const [theme, setThemeState] = useState<Theme>(
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  )
  const [material, setMaterialState] = useState<Material>(() =>
    normalizeMaterial(document.documentElement.dataset.material),
  )
  const [accent, setAccentState] = useState<string>(readAccent)
  const [background, setBackgroundState] = useState<BackgroundSettings>(readBackground)
  const [homeCopy, setHomeCopyState] = useState<HomeCopy>(readHomeCopy)
  const [scanOnStart, setScanOnStartState] = useState<boolean>(readScanOnStart)
  const [logLevel, setLogLevelState] = useState<string>('info')
  const [windowFrame, setWindowFrame] = useState<AppearanceSettings['windowFrame']>('customShadow')
  const [windowRadius, setWindowRadius] = useState(8)
  const [logRetentionDays, setLogRetentionDays] = useState(30)
  const [sharedConfig, setSharedConfig] = useState(true)
  const [pendingBackground, setPendingBackground] = useState(false)

  const hostAppearanceRef = useRef<AppearanceSettings | null>(null)
  const pendingBackgroundSave = useRef<{
    base: AppearanceSettings
    patch: Partial<AppearanceSettings>
    frame: number
  } | null>(null)
  useEffect(
    () => () => {
      if (pendingBackgroundSave.current) {
        cancelAnimationFrame(pendingBackgroundSave.current.frame)
        pendingBackgroundSave.current = null
      }
    },
    [],
  )

  // 主题色一变就同步进 CSS 变量；首帧缓存由 index.html 的内联脚本读取
  useEffect(() => {
    applyAccent(theme, accent)
  }, [theme, accent])

  useLayoutEffect(() => {
    document.documentElement.dataset.material = material
    try {
      localStorage.setItem('meetstar.material', material)
    } catch {
      // 首帧缓存不可用时，宿主设置仍可在初始化时恢复。
    }
  }, [material])

  const notifyWriteFailure = useRef<(message: string) => void>(() => {})
  useEffect(() => {
    // 通知函数在 effect 中更新，避免渲染期写 ref（react-hooks/refs）。
    notifyWriteFailure.current = (message: string) => {
      console.warn('外观设置写入宿主失败', message)
    }
  }, [t])

  const persistAppearance = useCallback(
    (patch: Partial<AppearanceSettings>): void => {
      const base = hostAppearanceRef.current
      if (!desktop || !base) return
      const next: AppearanceSettings = { ...base, ...patch }
      hostAppearanceRef.current = next
      const save = (
        base: AppearanceSettings,
        next: AppearanceSettings,
        patch: Partial<AppearanceSettings>,
      ) =>
        void saveAppearance(next).catch(() => {
          if (hostAppearanceRef.current === next && 'logLevel' in patch) {
            hostAppearanceRef.current = base
            setLogLevelState(base.logLevel)
          }
          if (
            hostAppearanceRef.current === next &&
            ('windowFrame' in patch || 'windowRadius' in patch || 'logRetentionDays' in patch)
          ) {
            hostAppearanceRef.current = base
            setWindowFrame(base.windowFrame)
            setWindowRadius(base.windowRadius)
            setLogRetentionDays(base.logRetentionDays ?? 30)
          }
          notifyWriteFailure.current(t('error.actionFailed'))
        })
      const pending = pendingBackgroundSave.current
      if (pending) {
        pending.patch = { ...pending.patch, ...patch }
        return
      }
      if (base.backgroundKind === 'none' && next.backgroundKind !== 'none') {
        // 原生模糊清除前先让 WebView 绘制不透明画布，避免桌面短暂透出。
        const queued = { base, patch, frame: 0 }
        setPendingBackground(true)
        pendingBackgroundSave.current = queued
        queued.frame = requestAnimationFrame(() => {
          queued.frame = requestAnimationFrame(() => {
            pendingBackgroundSave.current = null
            setPendingBackground(false)
            const latest = { ...queued.base, ...queued.patch }
            hostAppearanceRef.current = latest
            save(queued.base, latest, queued.patch)
          })
        })
        return
      }
      save(base, next, patch)
    },
    [desktop, t],
  )

  const applyHost = useCallback((appearance: AppearanceSettings) => {
    const pending = pendingBackgroundSave.current
    if (pending) {
      pending.base = appearance
      appearance = { ...appearance, ...pending.patch }
    }
    hostAppearanceRef.current = appearance
    setSharedConfig(!appearance.independentGameConfig)
    setWindowFrame(appearance.windowFrame)
    setWindowRadius(appearance.windowRadius)
    setLogRetentionDays(appearance.logRetentionDays ?? 30)
    if (appearance.theme === 'light' || appearance.theme === 'dark') {
      setThemeState(appearance.theme)
      document.documentElement.dataset.theme = appearance.theme
      try {
        localStorage.setItem(THEME_KEY, appearance.theme)
      } catch {
        // 存不下只影响下次启动的默认值，不影响当前切换
      }
    }
    setMaterialState(normalizeMaterial(appearance.material))
    setAccentState(appearance.accent)
    setBackgroundState(
      normalizeBackground({
        kind: appearance.backgroundKind,
        opacity: appearance.backgroundOpacity,
        showGameArtworkInTransparent: appearance.showGameArtworkInTransparent,
        showGameArtworkInGrid: appearance.showGameArtworkInGrid,
        dim: appearance.backgroundDim,
        blur: appearance.backgroundBlur,
      }),
    )
    setHomeCopyState(
      normalizeHomeCopy({ title: appearance.homeTitle, tagline: appearance.homeTagline }),
    )
    setScanOnStartState(appearance.scanOnStart)
    try {
      localStorage.setItem(SCAN_ON_START_KEY, appearance.scanOnStart ? '1' : '0')
    } catch {
      // 记不住只影响下次启动
    }
    setLogLevelState(appearance.logLevel)
  }, [])

  const setTheme = useCallback(
    (value: Theme) => {
      setThemeState(value)
      document.documentElement.dataset.theme = value
      try {
        localStorage.setItem(THEME_KEY, value)
      } catch {
        // 存不下只影响下次启动的默认值，不影响当前切换
      }
      persistAppearance({ theme: value })
    },
    [persistAppearance],
  )

  const setAccent = useCallback(
    (value: string) => {
      const normalized = writeAccent(value)
      setAccentState(normalized)
      persistAppearance({ accent: normalized })
    },
    [persistAppearance],
  )

  const setBackground = useCallback(
    (value: BackgroundSettings) => {
      const normalized = writeBackground(value)
      setBackgroundState(normalized)
      persistAppearance({
        backgroundKind: normalized.kind,
        backgroundOpacity: normalized.opacity,
        showGameArtworkInTransparent: normalized.showGameArtworkInTransparent,
        showGameArtworkInGrid: normalized.showGameArtworkInGrid,
        backgroundDim: normalized.dim,
        backgroundBlur: normalized.blur,
      })
    },
    [persistAppearance],
  )

  const setHomeCopy = useCallback(
    (patch: Partial<HomeCopy>) => {
      const normalized = writeHomeCopy({ ...homeCopy, ...patch })
      setHomeCopyState(normalized)
      persistAppearance({ homeTitle: normalized.title, homeTagline: normalized.tagline })
    },
    [homeCopy, persistAppearance],
  )

  const resetHomeCopy = useCallback(() => {
    clearHomeCopy()
    setHomeCopyState({ title: '', tagline: '' })
    persistAppearance({ homeTitle: '', homeTagline: '' })
  }, [persistAppearance])

  const setScanOnStart = useCallback(
    (value: boolean) => {
      setScanOnStartState(value)
      try {
        localStorage.setItem(SCAN_ON_START_KEY, value ? '1' : '0')
      } catch {
        // 记不住只影响下次启动
      }
      persistAppearance({ scanOnStart: value })
    },
    [persistAppearance],
  )

  const setLogLevel = useCallback(
    (value: string) => {
      setLogLevelState(value)
      persistAppearance({ logLevel: value })
    },
    [persistAppearance],
  )

  const setThemeFromControl = useCallback(
    (value: Theme, origin: HTMLElement) => {
      if (value === theme) return
      // 揭示期间标题栏继续显示发起时的主题图标，传给 CSS 选择器。
      document.documentElement.dataset.themeFrom = theme
      revealAppearance('theme', origin, () => setTheme(value))
    },
    [theme, setTheme],
  )

  const setMaterialFromControl = useCallback(
    (value: Material, origin: HTMLElement) => {
      if (value === material) return
      revealAppearance('material', origin, () => {
        setMaterialState(value)
        persistAppearance({ material: value })
      })
    },
    [material, persistAppearance],
  )

  const update = useCallback(
    (patch: Partial<AppearanceSettings>): void => {
      if ('theme' in patch && (patch.theme === 'light' || patch.theme === 'dark')) {
        setThemeState(patch.theme)
        document.documentElement.dataset.theme = patch.theme
        try {
          localStorage.setItem(THEME_KEY, patch.theme)
        } catch {
          // 存不下只影响下次启动的默认值，不影响当前切换
        }
      }
      if ('material' in patch) setMaterialState(normalizeMaterial(patch.material))
      if ('accent' in patch && typeof patch.accent === 'string') {
        setAccentState(writeAccent(patch.accent))
      }
      if (
        'backgroundKind' in patch ||
        'backgroundOpacity' in patch ||
        'backgroundDim' in patch ||
        'backgroundBlur' in patch ||
        'showGameArtworkInTransparent' in patch ||
        'showGameArtworkInGrid' in patch
      ) {
        setBackgroundState(
          normalizeBackground({
            kind: patch.backgroundKind ?? background.kind,
            opacity: patch.backgroundOpacity ?? background.opacity,
            showGameArtworkInTransparent:
              patch.showGameArtworkInTransparent ?? background.showGameArtworkInTransparent,
            showGameArtworkInGrid: patch.showGameArtworkInGrid ?? background.showGameArtworkInGrid,
            dim: patch.backgroundDim ?? background.dim,
            blur: patch.backgroundBlur ?? background.blur,
          }),
        )
      }
      if ('homeTitle' in patch || 'homeTagline' in patch) {
        setHomeCopyState(normalizeHomeCopy({ ...homeCopy, ...patch }))
      }
      if ('scanOnStart' in patch) {
        setScanOnStartState(Boolean(patch.scanOnStart))
        try {
          localStorage.setItem(SCAN_ON_START_KEY, patch.scanOnStart ? '1' : '0')
        } catch {
          // 记不住只影响下次启动
        }
      }
      if ('logLevel' in patch && typeof patch.logLevel === 'string') {
        setLogLevelState(patch.logLevel)
      }
      persistAppearance(patch)
    },
    [background, homeCopy, persistAppearance],
  )

  const preview = useCallback(
    (patch: Partial<AppearanceSettings>): void => {
      if ('accent' in patch && typeof patch.accent === 'string') setAccentState(patch.accent)
      if ('backgroundKind' in patch || 'backgroundDim' in patch || 'backgroundBlur' in patch) {
        setBackgroundState(
          normalizeBackground({
            kind: patch.backgroundKind ?? background.kind,
            opacity: patch.backgroundOpacity ?? background.opacity,
            showGameArtworkInTransparent: background.showGameArtworkInTransparent,
            showGameArtworkInGrid: background.showGameArtworkInGrid,
            dim: patch.backgroundDim ?? background.dim,
            blur: patch.backgroundBlur ?? background.blur,
          }),
        )
      }
    },
    [background],
  )

  return {
    theme,
    material,
    accent,
    background,
    homeCopy,
    scanOnStart,
    logLevel,
    windowFrame,
    windowRadius,
    logRetentionDays,
    sharedConfig,
    pendingBackground,
    update,
    preview,
    revert: () => {
      const base = hostAppearanceRef.current
      if (base) applyHost(base)
    },
    setTheme,
    setAccent,
    setBackground,
    setHomeCopy,
    resetHomeCopy,
    setScanOnStart,
    setLogLevel,
    setThemeFromControl,
    setMaterialFromControl,
    applyHost,
    hasHostSnapshot: () => hostAppearanceRef.current !== null,
  }
}
