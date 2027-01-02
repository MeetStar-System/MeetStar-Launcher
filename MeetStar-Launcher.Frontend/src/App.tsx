import GamepadIcon from './components/GamepadIcon'
import GameSectionIcon from './pages/home/GameSectionIcon'
import SectionNav from './components/ui/SectionNav'
import PlayHistory, { playTime } from './pages/home/PlayHistory'
import { useRuntimeStatus } from './app/useRuntimeStatus'
import { gameSessions, onSessionsChanged } from './api/sessions'
import { hasAccountConsent, hasConsent, rememberConsent } from './app/consent'
import ConsentDialog from './app/ConsentDialog'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useEffectEvent,
  useState,
} from 'react'
import { avatarEmail } from './account/avatar'
import { LocaleProvider, useLocale } from './i18n/react'
import {
  playEnter,
  prefersReducedMotion,
  shakeDialog,
  playTipChange,
  revealAppearance,
  useChangeTween,
  useBackdropLayers,
  useHomeEntrance,
  useGameActions,
  anchorDrawer,
  playButtonRipple,
  playSettingsIcon,
  useGamePanel,
  enterGamePage,
  exitGamePage,
  useLayoutMotion,
  useViewPresence,
} from './motion'
import Checkbox from './components/ui/Checkbox'
import IconButton from './components/ui/IconButton'
import {
  setupTray,
  onWindowClose,
  showWindowForClose,
  finishClose,
  previewStartup,
  previewWindowRadius,
} from './api/windowApi'
import TitleBar from './components/TitleBar'
import { useStartupExperience } from './app/useStartupExperience'
import { requiresStartupNotice } from './releaseChannel'
import Diagnostics from './pages/settings/Diagnostics'
import Instances from './pages/home/Instances'
import DebugPanel from './pages/settings/DebugPanel'
import Sidebar from './components/Sidebar'
import type { SidebarHandle } from './components/Sidebar'
import LibraryView from './pages/library/LibraryView'
import type { ModsViewHandle } from './pages/mods/ModsView'
import { loadModAdapters, modAdapter, type ModAdapter } from './api/mods'
import SettingsView, {
  readSettingsSection,
  type SettingsSection,
} from './pages/settings/SettingsView'
import AccountView from './pages/account/AccountView'
import Btn from './components/ui/Btn'
import { gameResumeTarget, supportsSaves, type ResumeSave } from './api/gameSaves'
import type { PreferencesHandle } from './pages/home/GamePreferencesView'
import { SkeletonGroup, type SkeletonShape } from './components/ui/Skeleton'
import Icon from './components/ui/Icon'
import RefreshIcon from './components/ui/RefreshIcon'
import { startTask } from './api/launchTasks'
import { useLaunchTasks } from './app/useLaunchTasks'
import { useLaunchHealth } from './app/useLaunchHealth'
import ModalDialog from './components/ui/ModalDialog'
import ToastHost from './components/ui/ToastHost'
import MemorySettings from './components/MemorySettings'
import { notify } from './components/ui/toast'
import {
  loadApps,
  launchApp,
  detectParadoxGames,
  openConfigFolder,
  getConfigPath,
  loadAppearance,
  saveAppearance,
  setGameConfigShared,
  isDesktop,
  IpcError,
} from './api/bridge'
import { hasCommandTransport } from './api/ipc'
import { onAppsChanged, onAppearanceChanged, onPluginOpenRequested } from './api/bus'
import { takePendingPluginPaths } from './api/plugins'
import {
  restoreAccount,
  getAccountState,
  accountUnavailableCode,
  type AccountState,
  type AccountUnavailableCode,
} from './api/account'
import { readAccountCache } from './api/accountCache'
import { applyAccent, readAccent, writeAccent } from './appearance/appearance'
import {
  DEFAULT_BACKGROUND,
  MAX_WALLPAPER_BYTES,
  clearWallpaper,
  loadWallpaper,
  normalizeBackground,
  readBackground,
  saveWallpaper,
  writeBackground,
  type BackgroundSettings,
} from './appearance/wallpaper'
import {
  clearHomeCopy,
  normalizeHomeCopy,
  readHomeCopy,
  writeHomeCopy,
  type HomeCopy,
} from './i18n/home-copy'
import { readSelectedGame, writeSelectedGame } from './games/selected-game'
import { introFor } from './pages/home/game-intros'
import { toContentLocale } from './i18n/content-locale'
import { errorCodeToKey, FALLBACK_ERROR_KEY } from './i18n/errorKeys'
import { attachResizeJelly } from './app/resize-jelly'
import { useHomeChrome } from './app/useHomeChrome'
import { coverFor } from './games/game-covers'
import { requestArtwork } from './games/artwork'
import { requestGameVersion } from './games/game-version'
import type { AppearanceSettings, GameItem, LauncherApp } from './types'
import StartupScreen from './app/StartupScreen'
import { useStartupStage } from './app/useStartupStage'
import LaunchButton from './pages/home/LaunchButton'
import RecentCard from './pages/home/RecentCard'
import SteamNews from './pages/home/SteamNews'
import HomeWelcome from './pages/home/HomeWelcome'
import HomeTypedText from './pages/home/HomeTypedText'
import HomeMark from './pages/home/HomeMark'

type LaunchEvent = { name: string; at: number }

type NavigationEntry = { view: View; depth: number }

function navigationDirection(from: NavigationEntry, to: NavigationEntry): 1 | -1 {
  return to.depth > from.depth ? 1 : -1
}

// 续玩目标异步返回，按钮挂载时页面入场动画可能已经结束。
function enterResumeButton(row: HTMLDivElement | null): (() => void) | undefined {
  if (!row || prefersReducedMotion()) return
  const tween = playEnter(row, 'homeAction')
  return () => {
    tween.kill()
  }
}

function isCollectionEntry(entry: NavigationEntry): boolean {
  return entry.view === 'collection'
}

function isHomeEntry(entry: NavigationEntry): boolean {
  return entry.view === 'library'
}

const DEVELOPMENT_NOTICE_KEY = 'meetstar.developmentNoticeShown'
type Theme = 'light' | 'dark'
type Material = 'acrylic' | 'frosted' | 'solid'

const THEME_KEY = 'meetstar.theme'
const SCAN_ON_START_KEY = 'meetstar.scanOnStart'
/** 启动记录：宿主是外观权威，本地仅作首帧缓存与浏览器预览降级 */
const LAUNCH_KEY = 'meetstar.launches'
const LEGACY_KEY = 'meetstar.last'
const MAX_RECENT_GAMES = 5
const MAX_CACHED_GAMES = 40

const ActiveModsView = lazy(() => import('./pages/mods/ActiveModsView'))
const DownloadsView = lazy(() => import('./pages/downloads/DownloadsView'))
const GameSavesView = lazy(() => import('./pages/home/GameSavesView'))
const GameOptionsView = lazy(() => import('./pages/home/GameOptionsView'))
const GamePreferencesView = lazy(() => import('./pages/home/GamePreferencesView'))

/** 启动期骨架按目标视图取形状：与各视图真实内容同构，数据到位后不跳版 */
const STARTUP_SHAPES: Record<View, SkeletonShape[]> = {
  library: ['title', 'text'],
  collection: Array.from({ length: 8 }, () => 'card' as const),
  settings: ['title', 'line', 'line', 'line', 'line'],
  downloads: ['title', 'block', 'block'],
}
const COVER_FALLBACK_BLUR = 18
const DARK_BACKDROP_DIM = 0.2
const GAME_BACKDROP_DIM = 0.18
const TRANSPARENT_GAME_BACKDROP_DIM = 0.12
const GRID_GAME_BACKDROP_DIM = 0.5
/** 背景图饱和度增强为固定值：材质档位只作用于面板类表面，换材质时背景保持不变。 */
const WALLPAPER_SATURATION = 1.16
/** 启动再快也让忙碌态留足时间，否则用户看不到任何反馈 */
const MIN_LAUNCH_FEEDBACK = 420
/** 小贴士自动换条周期；进度条动画时长必须与此一致（main.css .home-tip-progress） */
const TIP_ROTATE_MS = 10_000

function isLaunchEvent(value: unknown): value is LaunchEvent {
  if (typeof value !== 'object' || value === null) return false
  const event = value as { name?: unknown; at?: unknown }
  return typeof event.name === 'string' && typeof event.at === 'number' && event.at > 0
}

function latestLaunches(events: LaunchEvent[]): LaunchEvent[] {
  const seen = new Set<string>()
  return [...events]
    .sort((a, b) => b.at - a.at)
    .filter((event) => {
      if (seen.has(event.name)) return false
      seen.add(event.name)
      return true
    })
    .slice(0, MAX_CACHED_GAMES)
}

function readLaunches(): LaunchEvent[] {
  try {
    const raw = localStorage.getItem(LAUNCH_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return latestLaunches(parsed.filter(isLaunchEvent))
      }
    }
    // 旧版本只记一条「上次启动」，升级后并入，避免详情页从零开始
    const legacy = localStorage.getItem(LEGACY_KEY)
    if (legacy) {
      const parsed: unknown = JSON.parse(legacy)
      if (isLaunchEvent(parsed)) return [parsed]
    }
  } catch {
    // 记录损坏就当作没有，页面自然显示「尚未启动」
  }
  return []
}

function cacheLaunches(events: LaunchEvent[]): void {
  try {
    localStorage.setItem(LAUNCH_KEY, JSON.stringify(events))
  } catch {
    // 缓存写入失败时，当前会话仍使用最新的启动记录。
  }
}

function normalizeMaterial(value: unknown): Material {
  return value === 'frosted' || value === 'solid' ? value : 'acrylic'
}

function readScanOnStart(): boolean {
  try {
    return localStorage.getItem(SCAN_ON_START_KEY) !== '0'
  } catch {
    return true
  }
}

/** 事件载荷里的 GameItem 收敛成列表与编辑表单共用的 LauncherApp 形状。 */
function toLauncherApps(items: GameItem[]): LauncherApp[] {
  return items.map((item) => ({
    instanceId: item.instanceId,
    gameId: item.gameId,
    preferredPack: item.preferredPack,
    name: item.name,
    executablePath: item.executablePath,
    arguments: item.arguments ?? null,
    workingDirectory: item.workingDirectory ?? null,
    iconPath: item.iconPath ?? null,
  }))
}

/**
 * 把宿主外观字段增量同步到现有的 state 与 DOM。
 *
 * 使用界面各设置项的同步入口，将宿主值写回对应控件和首帧缓存。
 */
function syncAppearance(
  appearance: AppearanceSettings,
  setters: {
    setTheme: (value: Theme) => void
    setMaterial: (value: Material) => void
    setAccent: (value: string) => void
    setBackground: (value: BackgroundSettings) => void
    setHomeCopy: (patch: Partial<HomeCopy>) => void
    setScanOnStart: (value: boolean) => void
    setLogLevel: (value: string) => void
    setSelectedName: (value: string | null) => void
  },
): void {
  if (appearance.theme === 'light' || appearance.theme === 'dark') {
    setters.setTheme(appearance.theme)
  }
  setters.setMaterial(normalizeMaterial(appearance.material))
  setters.setAccent(appearance.accent)
  setters.setBackground(
    normalizeBackground({
      kind: appearance.backgroundKind,
      opacity: appearance.backgroundOpacity,
      showGameArtworkInTransparent: appearance.showGameArtworkInTransparent,
      showGameArtworkInGrid: appearance.showGameArtworkInGrid,
      dim: appearance.backgroundDim,
      blur: appearance.backgroundBlur,
    }),
  )
  setters.setHomeCopy(
    normalizeHomeCopy({ title: appearance.homeTitle, tagline: appearance.homeTagline }),
  )
  setters.setScanOnStart(appearance.scanOnStart)
  setters.setLogLevel(appearance.logLevel)
  setters.setSelectedName(appearance.selectedGame || null)
}

type View = 'library' | 'collection' | 'settings' | 'downloads'

function LauncherApp({
  startupReady,
  setStartupReady,
  startupBlocking,
}: {
  startupReady: boolean
  setStartupReady: (ready: boolean) => void
  startupBlocking: boolean
}) {
  const { t, locale } = useLocale()

  const [apps, setApps] = useState<LauncherApp[]>([])
  const [diagnosticName, setDiagnosticName] = useState<string | null>(null)
  const diagnosticGame = apps.find((item) => item.name === diagnosticName)
  useEffect(() => {
    function open(event: Event) {
      setDiagnosticName((event as CustomEvent<string>).detail)
    }
    window.addEventListener('msl-diagnostics', open)
    return () => window.removeEventListener('msl-diagnostics', open)
  }, [])
  const desktop = isDesktop()
  const [startupNoticeDismissed, dismissStartupNotice] = useState(() => {
    if (__APP_RELEASE_CHANNEL__ !== 'development') return false
    try {
      return sessionStorage.getItem(DEVELOPMENT_NOTICE_KEY) === '1'
    } catch {
      return false
    }
  })
  const startupNoticeOpen =
    !startupBlocking &&
    !startupNoticeDismissed &&
    (__APP_RELEASE_CHANNEL__ === 'development' || __APP_RELEASE_CHANNEL__ === 'beta') &&
    requiresStartupNotice(__APP_RELEASE_CHANNEL__)
  useEffect(() => {
    if (!startupNoticeOpen || __APP_RELEASE_CHANNEL__ !== 'development') return
    try {
      sessionStorage.setItem(DEVELOPMENT_NOTICE_KEY, '1')
    } catch {
      // 会话存储不可用时，刷新后仍会显示开发版提醒。
    }
  }, [startupNoticeOpen])
  const startupNotice = t('release.startupNotice', {
    channel: t(`release.channels.${__APP_RELEASE_CHANNEL__}`),
    version: `v${__APP_VERSION__}`,
  })
  const startupNoticeShown = useRef(false)
  useEffect(() => {
    if (
      startupBlocking ||
      startupNoticeShown.current ||
      __APP_RELEASE_CHANNEL__ !== 'preview' ||
      !requiresStartupNotice(__APP_RELEASE_CHANNEL__)
    )
      return
    startupNoticeShown.current = true
    notify(startupNotice, { dismissible: true, tone: 'info' })
  }, [startupBlocking, startupNotice])
  const [pluginOpenRequests, setPluginOpenRequests] = useState(0)
  const handledPluginOpen = useRef(0)
  const [developerMode, setDeveloperModeState] = useState(() => {
    try {
      return localStorage.getItem('meetstar.developer-mode') === 'true'
    } catch {
      return false
    }
  })
  useLayoutEffect(() => {
    if (developerMode) return
    // 保留事件传播，让游戏页和游戏库继续打开自己的菜单。
    const preventNativeMenu = (event: MouseEvent) => event.preventDefault()
    window.addEventListener('contextmenu', preventNativeMenu, true)
    return () => window.removeEventListener('contextmenu', preventNativeMenu, true)
  }, [developerMode])
  const canScanGames = hasCommandTransport()
  const [viewHistory, setViewHistory] = useState<NavigationEntry[]>([{ view: 'library', depth: 0 }])
  const navigationEntry = viewHistory[viewHistory.length - 1]
  const view = navigationEntry.view
  const mainRef = useRef<HTMLElement>(null)
  const settingsScrollRef = useRef<HTMLDivElement>(null)
  const displayedEntryRef = useRef(navigationEntry)
  const scrollPositions = useRef(new WeakMap<NavigationEntry, number>())
  const preferencesRef = useRef<PreferencesHandle>(null)
  const modsRef = useRef<ModsViewHandle>(null)

  const rememberScroll = useCallback(() => {
    const scroller = settingsScrollRef.current ?? mainRef.current
    if (scroller) scrollPositions.current.set(displayedEntryRef.current, scroller.scrollTop)
  }, [])
  const setView = useCallback(
    (next: View) => {
      rememberScroll()
      setViewHistory((history) => {
        if (next === history[history.length - 1].view) return history
        const entry = { view: next, depth: next === 'library' ? 0 : history.length }
        return next === 'library' ? [entry] : [...history, entry]
      })
    },
    [rememberScroll],
  )
  const goBack = useCallback(() => {
    if (preferencesRef.current && !preferencesRef.current.confirmLeave()) return
    rememberScroll()
    setViewHistory((history) => {
      if (history.length <= 1) return history
      return history.slice(0, -1)
    })
  }, [rememberScroll])
  const [modAdapters, setModAdapters] = useState<ModAdapter[]>([])
  useEffect(() => {
    let disposed = false
    void loadModAdapters()
      .then((items) => {
        if (!disposed) setModAdapters(items)
      })
      .catch(console.error)
    return () => {
      disposed = true
    }
  }, [])
  const [gamePage, setGamePage] = useState<'saves' | 'dlc' | 'settings' | 'mods' | 'info'>(
    'settings',
  )
  const showSaves = gamePage === 'saves'
  const [preferencesName, setPreferencesName] = useState<string | null>(null)
  const modsGameName = gamePage === 'mods' ? preferencesName : null
  const requestView = useCallback(
    (next: View) => {
      if (preferencesRef.current && !preferencesRef.current.confirmLeave()) return
      if (modsGameName !== null && modsRef.current && !modsRef.current.confirmLeave()) return
      setPreferencesName(null)
      setView(next)
    },
    [modsGameName, setView],
  )
  const [selectedName, setSelectedName] = useState<string | null>(null)
  /** 宿主窗口是否在前台：失焦时把标题栏、侧栏和主视觉压暗一档 */
  const [windowFocused, setWindowFocused] = useState(true)

  /** 账户抽屉的开关（账户内容在 AccountView 内部，这里只管开合） */
  const [accountAccepted] = useState(hasAccountConsent)
  const [restoringAccount, setRestoringAccount] = useState(accountAccepted)
  const [accountOpen, setAccountOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState<SettingsSection>(readSettingsSection)
  /**
   * 宿主外观整份快照：get_appearance 与 appearance.changed 都写进这里，
   * 各 setter 只改这份快照的一个字段再整份回写宿主，界面不另建第二套设置语义。
   * 浏览器预览时为 null，写回降级为本地首帧缓存。
   */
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
  const [windowFrame, setWindowFrame] = useState<AppearanceSettings['windowFrame']>('customShadow')
  const [windowRadius, setWindowRadius] = useState(8)
  /** 正在扫描本机已装的 P 社游戏；ref 双胞胎挡住并发重入（state 更新有一步延迟） */
  const [scanning, setScanning] = useState(false)
  const scanningRef = useRef(false)

  const [account, setAccount] = useState<AccountState | null>(null)
  /**
   * 标题栏文案：未登录与模块不可用时直接显示在按钮里；登录后按钮只留头像，
   * 昵称退到 tooltip 与无障碍名称，邮箱在任何一处都不出现。
   * 固定状态存 key（切换语言时跟着变），登录后的名字存原文——
   * 存成字符串会让切成英文后的标题栏一直停在中文。
   */
  const [accountLabelSource, setAccountLabelSource] = useState<
    { key: 'signIn' | 'signedIn' | 'unavailable' } | { text: string }
  >({ key: 'signIn' })
  const accountLabel =
    'text' in accountLabelSource ? accountLabelSource.text : t(`titlebar.${accountLabelSource.key}`)
  const [accountUnavailable, setAccountUnavailable] = useState<AccountUnavailableCode | null>(null)
  const accountUnavailableKey = errorCodeToKey(accountUnavailable ?? undefined)
  const accountTip = accountUnavailableKey
    ? t(accountUnavailableKey)
    : 'text' in accountLabelSource
      ? accountLabelSource.text
      : t('titlebar.account')
  /** 头像取自邮箱哈希；与文案分开存，昵称为空时头像仍然成立 */
  const [accountEmail, setAccountEmail] = useState<string | null>(null)
  const accountSignedIn = account?.signedIn === true

  const [configPath, setConfigPath] = useState('')

  /** 侧栏实例：只用来在主区被点击时调 collapse() */
  const sidebarRef = useRef<SidebarHandle>(null)

  const frameRef = useRef<HTMLDivElement>(null)

  /** 正在启动的游戏名：侧栏行与首页启动按钮据此进入忙碌态，并忽略重复点击 */
  const [launching, setLaunching] = useState<string | null>(null)
  const [failedLaunch, setFailedLaunch] = useState<string | null>(null)
  const launchPending = useRef(false)
  const launchQueue = useLaunchTasks(desktop && !startupBlocking)
  const { running, external } = useRuntimeStatus(desktop && !startupBlocking, startupNoticeOpen)

  const [launches, setLaunches] = useState<LaunchEvent[]>(readLaunches)
  const recentGames = useMemo(() => {
    const appByName = new Map(apps.map((app) => [app.name, app]))
    return launches.flatMap(({ name, at }) => {
      const app = appByName.get(name)
      return app ? [{ app, at }] : []
    })
  }, [apps, launches])
  const sidebarGames = useMemo(
    () => recentGames.slice(0, MAX_RECENT_GAMES).map((entry) => entry.app),
    [recentGames],
  )

  const [density, setDensity] = useState<'standard' | 'compact'>('standard')
  const [followSystem, setFollowSystem] = useState(false)
  useEffect(() => {
    if (!followSystem || !window.matchMedia) return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const sync = () => showTheme(media.matches ? 'dark' : 'light')
    sync()
    media.addEventListener?.('change', sync)
    return () => media.removeEventListener?.('change', sync)
  }, [followSystem])
  const [theme, setThemeState] = useState<Theme>(
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  )
  const [material, setMaterialState] = useState<Material>(() =>
    normalizeMaterial(document.documentElement.dataset.material),
  )
  const [accent, setAccentState] = useState<string>(readAccent)
  const [background, setBackgroundState] = useState<BackgroundSettings>(readBackground)
  const [homeCopy, setHomeCopyState] = useState<HomeCopy>(readHomeCopy)
  const [sharedConfig, setSharedConfig] = useState(true)
  const [switchingConfig, setSwitchingConfig] = useState(false)
  const [scanOnStart, setScanOnStartState] = useState<boolean>(readScanOnStart)
  function saveMemory(memoryOptimization: NonNullable<AppearanceSettings['memoryOptimization']>) {
    setMemory(memoryOptimization)
    persistAppearance({ memoryOptimization })
  }
  const [memory, setMemory] = useState<AppearanceSettings['memoryOptimization']>()
  const [hideOnLaunch, setHideOnLaunch] = useState(true)
  const [toastPosition, setToastPosition] = useState<'center' | 'right'>('center')
  useEffect(() => {
    document.documentElement.dataset.toastPosition = toastPosition
  }, [toastPosition])
  const [closeBehavior, setCloseBehavior] =
    useState<NonNullable<AppearanceSettings['closeBehavior']>>('ask')
  const [closeRequests, setCloseRequests] = useState(0)
  const closeOpen = closeRequests > 0
  const attachCloseReminder = useCallback(
    (label: HTMLLabelElement | null) => {
      const panel = label?.closest<HTMLElement>('[role="dialog"]')
      if (closeRequests && panel) return shakeDialog(panel)
    },
    [closeRequests],
  )
  const [rememberClose, setRememberClose] = useState(false)
  const [trayReady, setTrayReady] = useState(false)
  const [closing, setClosing] = useState(false)
  const closingRef = useRef(false)
  const showLabel = t('settings.closeBehavior.show')
  const exitLabel = t('settings.closeBehavior.exit')
  useEffect(() => {
    if (!desktop || startupBlocking) return
    let active = true
    void setupTray(showLabel, exitLabel)
      .then(() => {
        if (active) setTrayReady(true)
      })
      .catch((error) => {
        if (active) setTrayReady(false)
        console.warn('托盘初始化失败', error)
      })
    return () => {
      active = false
    }
  }, [desktop, startupBlocking, showLabel, exitLabel])
  async function completeClose(action: 'tray' | 'exit', remember: boolean): Promise<void> {
    if (closingRef.current) return
    closingRef.current = true
    setClosing(true)
    try {
      if (remember) {
        const base = hostAppearanceRef.current
        if (!base) throw new Error('外观设置未加载')
        const next = { ...base, closeBehavior: action }
        await saveAppearance(next)
        hostAppearanceRef.current = next
        setCloseBehavior(action)
      }
      await finishClose(action === 'tray')
      setCloseRequests(0)
      setRememberClose(false)
    } catch (error) {
      console.warn('关闭操作失败', error)
      notify(t('error.actionFailed'), { dismissible: true })
      setCloseRequests(1)
    } finally {
      closingRef.current = false
      setClosing(false)
    }
  }
  const requestClose = useEffectEvent(async () => {
    if (closingRef.current) return
    if (closeOpen || closeBehavior === 'ask' || (closeBehavior === 'tray' && !trayReady)) {
      await showWindowForClose().catch((error) => console.warn('激活主窗口失败', error))
      // 等待激活期间用户可能已取消或选定关闭方式。
      if (!closingRef.current) setCloseRequests((count) => (closeOpen && !count ? 0 : count + 1))
    } else void completeClose(closeBehavior, false)
  })
  useEffect(() => {
    if (!desktop || startupBlocking) return
    const listener = onWindowClose(() => requestClose())
    void listener.catch((error) => console.warn('关闭监听失败', error))
    return () => {
      void listener.then(
        (stop) => stop(),
        () => {},
      )
    }
  }, [desktop, startupBlocking])
  /**
   * 日志级别：宿主外观里持久化，首帧先用 info 占位。
   * 这是界面侧的显示值，真正的落盘阈值在宿主 `logging` 里，保存后立即生效。
   */
  const [logRetentionDays, setLogRetentionDays] = useState(30)
  const [logLevel, setLogLevelState] = useState<string>('info')
  /** 背景图的 object URL：图片本身在 IndexedDB，这里只留当前会话可用的地址 */
  const [wallpaperUrl, setWallpaperUrl] = useState<string | null>(null)
  const wallpaperObjectUrl = useRef<string | null>(null)
  /** 选中游戏的横版背景图地址；加载失败时退回封面。 */
  const [artwork, setArtwork] = useState<{ url: string; cover: boolean } | null>(null)
  /** 选中游戏安装目录声明的版本号；没有元数据时保持 null，首页不显示版本行 */
  const [gameVersion, setGameVersion] = useState<string | null | undefined>(null)
  const versionRequest = useRef(0)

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

  /**
   * 头像图片取不到时显示的首字，只认昵称。昵称为空就交给用户图标；
   * 「已登录」这类固定文案取首字会显示成「已」，从邮箱取又会把地址带进标题栏。
   */
  const accountInitial =
    accountSignedIn && 'text' in accountLabelSource
      ? accountLabelSource.text.trim().charAt(0).toUpperCase()
      : ''

  /** 选中只做精确匹配：没有选中时主区停留在主页字标，不自动挑第一个 */
  const selected = useMemo(
    () => apps.find((item) => item.name === selectedName) ?? null,
    [apps, selectedName],
  )
  // 模组页退场期间仍绑定原游戏，避免点击另一款游戏时重新载入编辑器。
  const modsGame = apps.find((item) => item.name === modsGameName) ?? null
  const activeAdapter = modAdapter(modsGame, modAdapters)

  /** 首页文字留空时回落到语言包，默认文案仍随界面语言切换 */
  const homeTitle = selected?.name || homeCopy.title || t('home.title')
  // 副标题三级回落：自定义副标题 > 选中游戏的介绍 > 语言包默认文案
  const homeTagline =
    homeCopy.tagline ||
    (selected ? introFor(selected.name, toContentLocale(locale)) : null) ||
    t('home.tagline')
  const launchLabel = selected ? t('home.launchNamed').replace('{name}', selected.name) : ''

  const executablePath = selected?.executablePath ?? null
  const gameCover = selected ? coverFor(selected.name) : null
  const canLoadGameArtwork =
    (background.kind === 'none' && background.showGameArtworkInTransparent) ||
    (background.kind === 'grid' && background.showGameArtworkInGrid)
  useEffect(() => {
    if (!canLoadGameArtwork || !executablePath) {
      setArtwork(null)
      return
    }

    // 新图完成解码前保留旧图，避免先闪出封面和底色。快速切换时丢弃迟到的结果。
    let cancelled = false
    async function load(path: string) {
      const hero = desktop ? await requestArtwork(path, locale) : null
      for (const url of [hero, gameCover]) {
        if (cancelled) return
        if (!url) continue
        const image = new Image()
        image.src = url
        try {
          await image.decode?.()
        } catch {
          continue
        }
        if (!cancelled) setArtwork({ url, cover: url !== hero })
        return
      }
      if (!cancelled) setArtwork(null)
    }
    void load(executablePath)
    return () => {
      cancelled = true
    }
  }, [executablePath, gameCover, locale, desktop, canLoadGameArtwork])

  const hasWallpaper = background.kind === 'image' && !!wallpaperUrl

  /** 版本串统一带 v 前缀：EU4 的 rawVersion 自带 v，HoI4 的不带 */
  const gameVersionLabel =
    gameVersion === undefined
      ? undefined
      : gameVersion
        ? /^v/i.test(gameVersion)
          ? gameVersion
          : `v${gameVersion}`
        : null

  /**
   * 版本与背景图分开取：版本来自安装目录的静态文件，不依赖 Steam；
   * 序号保证快速切换时只接受最后一次结果。
   */
  useEffect(() => {
    const request = ++versionRequest.current
    setGameVersion(desktop && executablePath ? undefined : null)
    if (!desktop || !executablePath) return

    let cancelled = false
    void requestGameVersion(executablePath).then((version) => {
      if (!cancelled && request === versionRequest.current) setGameVersion(version)
    })
    return () => {
      cancelled = true
    }
  }, [executablePath, desktop])

  const [displayedEntry, viewLeaving, stageRef] = useViewPresence(
    navigationEntry,
    navigationDirection,
    isHomeEntry,
    isCollectionEntry,
  )
  const displayedView = displayedEntry.view
  // 条目被移除或改名时，返回主页，避免同名条目重新出现时自动打开设置。
  if (preferencesName !== null && selected?.name !== preferencesName) setPreferencesName(null)
  const isHome = displayedView === 'library' && modsGame === null && !preferencesName
  const animatesGameLayout = startupReady && isHome && selected !== null
  const animatesViewLayout = animatesGameLayout || displayedView === 'settings'
  // 卡片正在滑动时，主区回弹会再拉动一次整组内容。
  useEffect(() => {
    const element = mainRef.current
    if (animatesViewLayout || !element) return
    return attachResizeJelly(element)
  }, [animatesViewLayout])

  const chromeOpacity = background.kind === 'grid' ? DEFAULT_BACKGROUND.opacity : background.opacity
  const isTransparentHome = isHome && background.kind === 'none'
  const hasPageSurfaces = !isHome
  const gameArtwork = artwork?.url ?? null
  const showTransparentArtwork =
    background.kind === 'none' &&
    background.showGameArtworkInTransparent &&
    isHome &&
    selected !== null &&
    gameArtwork !== null
  const clipGridArtwork =
    background.kind === 'grid' && background.showGameArtworkInGrid && isHome && selected !== null
  const showBackground = startupReady && (background.kind !== 'none' || showTransparentArtwork)
  const hideGridArtwork = background.kind === 'grid' && hasPageSurfaces
  // 「无」档只有在开关开启时才把游戏图叠进主内容区；关闭时只有主题底色。
  const backdropImage =
    showBackground && !hideGridArtwork
      ? hasWallpaper
        ? wallpaperUrl
        : showTransparentArtwork || clipGridArtwork
          ? gameArtwork
          : null
      : null
  const hasBackdrop = !!backdropImage && (!showTransparentArtwork || background.opacity > 0)

  useLayoutEffect(() => {
    displayedEntryRef.current = displayedEntry
    const main = mainRef.current
    const scroller = settingsScrollRef.current ?? main
    const stage = stageRef.current
    if (!main || !scroller || !stage) return
    const scrollTop = scrollPositions.current.get(displayedEntry) ?? 0
    scroller.scrollTop = scrollTop

    // 返回异步加载的长页面时，等待内容高度足够后恢复原位置。
    if (scroller.scrollTop >= scrollTop || typeof ResizeObserver === 'undefined') return
    const body = main.parentElement ?? main
    const observer = new ResizeObserver(() => {
      scroller.scrollTop = scrollTop
      if (scroller.scrollTop >= scrollTop) stopRestoring()
    })
    function stopRestoring(): void {
      observer.disconnect()
      body.removeEventListener('wheel', stopRestoring)
      body.removeEventListener('pointerdown', stopRestoring)
      body.removeEventListener('keydown', stopRestoring)
    }
    observer.observe(stage)
    if (scroller !== main && scroller.firstElementChild)
      observer.observe(scroller.firstElementChild)
    body.addEventListener('wheel', stopRestoring, { passive: true })
    body.addEventListener('pointerdown', stopRestoring, { passive: true })
    body.addEventListener('keydown', stopRestoring)
    return stopRestoring
  }, [displayedEntry, stageRef])

  /**
   * 右上角小贴士：换一次选中游戏推进一位（池内回卷），切回来也不重复同一条。
   * 计数只在这里递增，渲染纯派生；清单外游戏为 null，不渲染。
   * 10 秒自动换条：计时挂在 tipNth 上，手动换条同时重排计时，进度条与计时严格同步。
   */
  const [tipNth, setTipNth] = useState(0)
  const selectedTipsName = selected?.name ?? null
  const tipPrevGameRef = useRef<string | null>(null)
  useEffect(() => {
    if (selectedTipsName !== tipPrevGameRef.current) {
      tipPrevGameRef.current = selectedTipsName
      // 清单外游戏也推进计数：切回来时仍换一条，不重复
      setTipNth((n) => n + 1)
    }
  }, [selectedTipsName])
  // 欢迎页不需要解析整份双语攻略。加载完成后按当前游戏和语言取词。
  const [tips, setTips] = useState<typeof import('./pages/home/game-tips')>()
  useEffect(() => {
    if (!selectedTipsName || tips) return
    void import('./pages/home/game-tips')
      .then(setTips)
      .catch((error) => console.warn('加载游戏小贴士失败', error))
  }, [selectedTipsName, tips])
  const homeTip =
    selectedTipsName && tips ? tips.tipFor(selectedTipsName, tipNth, toContentLocale(locale)) : null
  const showHomeTip = isHome && homeTip !== null && !accountOpen
  const homeLayoutRef = useLayoutMotion(animatesGameLayout)
  useHomeEntrance(homeLayoutRef, startupReady && !startupBlocking && isHome, selectedTipsName)
  const tipRef = useChangeTween<HTMLDivElement>(
    startupReady && showHomeTip ? homeTip : null,
    playTipChange,
  )
  const adapter = modAdapter(selected, modAdapters)
  const cities = adapter?.gameId === 'cities_skylines'
  const hasDlc = !!adapter && ['hoi4', 'eu4', 'stellaris'].includes(adapter.executable)
  const hasPreferences =
    !!selected?.instanceId || cities || hasDlc || navigator.userAgent.includes('Windows')
  const hasSaves = !!selected && supportsSaves(selected.executablePath)
  const hasMods = !!adapter
  const gameActionsRef = useGameActions(
    startupReady && !startupBlocking && isHome ? selectedTipsName : null,
    hasMods,
  )
  useEffect(() => {
    if (!showHomeTip) return
    const timer = window.setTimeout(() => setTipNth((n) => n + 1), TIP_ROTATE_MS)
    return () => window.clearTimeout(timer)
  }, [showHomeTip, tipNth])

  /**
   * 没有横版图时封面仍会铺满整屏，但竖版封面裁切后就是一张放大的卡片；
   * 给回退封面固定加模糊，避免拉伸后的图案盖过首页内容。
   */
  const usingCoverFallback = !hasWallpaper && artwork?.cover === true

  const shadeGameBackdrop = isHome && selected !== null && hasBackdrop && !hasWallpaper
  const gameBackdropDim = clipGridArtwork
    ? GRID_GAME_BACKDROP_DIM
    : showTransparentArtwork
      ? TRANSPARENT_GAME_BACKDROP_DIM
      : GAME_BACKDROP_DIM
  const baseDim = hasWallpaper ? background.dim / 100 : shadeGameBackdrop ? gameBackdropDim : 0
  // 合并两层遮罩的透光率，让首页图标取样和实际背景使用同一亮度。
  const backdropDim =
    theme === 'dark' && hasBackdrop ? baseDim + (1 - baseDim) * DARK_BACKDROP_DIM : baseDim
  const backdropBlur = hasWallpaper ? background.blur : usingCoverFallback ? COVER_FALLBACK_BLUR : 0
  const wallpaperSaturation = WALLPAPER_SATURATION
  useHomeChrome(
    frameRef,
    hasBackdrop && !showTransparentArtwork && !clipGridArtwork ? backdropImage : null,
    backdropDim,
    backdropBlur,
    wallpaperSaturation,
    theme,
    hasPageSurfaces ? chromeOpacity / 100 : null,
  )

  const layersRef = useBackdropLayers(
    hasBackdrop ? backdropImage : null,
    hasWallpaper ? null : backdropBlur,
  )
  const backdropStyle = {
    '--wallpaper-dim': String(backdropDim),
    '--wallpaper-shade-color': shadeGameBackdrop
      ? clipGridArtwork && theme === 'light'
        ? '#444'
        : '#000'
      : undefined,
    '--wallpaper-blur': `${backdropBlur}px`,
    '--wallpaper-saturation': wallpaperSaturation,
  } as React.CSSProperties

  /** 透明档叠回窗口的画布浓度：0 完全透出桌面，100 只剩窗口底色。 */
  const surfaceVeil =
    background.kind === 'none' && !showTransparentArtwork ? background.opacity / 100 : 0

  const selectedBusy = selected !== null && launching === selected.name

  const selectedRunning = !!selected && running.includes(selected.name)
  const activeStage = launchQueue.tasks.find(
    (task) =>
      task.name === selected?.name &&
      !['running', 'completed', 'failed', 'cancelled'].includes(task.stage),
  )?.stage
  const launchText = selectedBusy
    ? activeStage
      ? t(`launchTask.${activeStage}`)
      : t('home.launching')
    : selected && external.includes(selected.name)
      ? t('launchTask.external')
      : selectedRunning
        ? t('home.running')
        : launchLabel
  /**
   * 把宿主错误转成界面文案。
   *
   * 优先按 `IpcError.code` 取词条：宿主错误串里的说明是中文硬编码，英文界面
   * 直接显示 message 会露出中文。`error.appNotFound` 带 `{name}` 占位，
   * 调用点知道刚操作的是哪个游戏，名字由调用方补——宿主错误串里不解析名字。
   * 没有专属词条的码才回退 message，最后兜底到通用失败提示。
   */
  const errorMessage = useCallback(
    (error: unknown, named?: Record<string, string | number>) => {
      if (!(error instanceof IpcError)) return t(FALLBACK_ERROR_KEY)
      if (error.code === 'MOD_IO') {
        const reason = error.message.match(/^\[(busy|denied|full|invalid|missing)\]/)?.[1]
        if (reason) return t(`diag.${reason as 'busy' | 'denied' | 'full' | 'invalid' | 'missing'}`)
      }
      const key = errorCodeToKey(error.code)
      if (!key) return error.message || t(FALLBACK_ERROR_KEY)
      return t(key, named)
    },
    [t],
  )

  /** 把宿主外观事件或首次拉取结果同步到现有 setter；只做增量，不重写主题系统。 */
  const applyAppearance = useCallback((appearance: AppearanceSettings) => {
    const pending = pendingBackgroundSave.current
    if (pending) {
      pending.base = appearance
      appearance = { ...appearance, ...pending.patch }
    }
    hostAppearanceRef.current = appearance
    setDensity(appearance.modListDensity === 'compact' ? 'compact' : 'standard')
    setFollowSystem(appearance.theme === 'system')
    setSharedConfig(!appearance.independentGameConfig)
    setWindowFrame(appearance.windowFrame)
    setWindowRadius(appearance.windowRadius)
    setMemory(appearance.memoryOptimization)
    setHideOnLaunch(appearance.hideOnLaunch ?? true)
    setToastPosition(appearance.toastPosition ?? 'center')
    setCloseBehavior(appearance.closeBehavior ?? 'ask')
    setLogRetentionDays(appearance.logRetentionDays ?? 30)
    const events = latestLaunches(appearance.launches.filter(isLaunchEvent))
    setLaunches(events)
    cacheLaunches(events)
    syncAppearance(appearance, {
      setTheme: showTheme,
      setMaterial: setMaterialState,
      setAccent: (value) => setAccentState(writeAccent(value)),
      setBackground: (value) => setBackgroundState(writeBackground(value)),
      setHomeCopy: (value) => setHomeCopyState(writeHomeCopy(value)),
      setScanOnStart: (value) => setScanOnStart(value, false),
      setLogLevel: setLogLevelState,
      setSelectedName: (value) => {
        setSelectedName(value)
        writeSelectedGame(value)
      },
    })
    // setters 是渲染期重建的普通函数，effect 只在挂载时跑一次（[] 依赖）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /**
   * 宿主是外观权威：把一处字段改动合并进整份快照后写回宿主。
   * ref 保存最新快照，避免连续两次改动各自基于过期 state 覆盖彼此；
   * 宿主归一化后广播 appearance.changed，再由 applyAppearance 校正界面。
   * 宿主缺席或快照未就绪（首次拉取前）时只保留本地首帧缓存，不发起 IPC。
   */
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
        void saveAppearance(next).catch((error: unknown) => {
          if (
            hostAppearanceRef.current === next &&
            ('modListDensity' in patch || 'theme' in patch)
          ) {
            applyAppearance(base)
          }
          if (hostAppearanceRef.current === next && 'logLevel' in patch) {
            hostAppearanceRef.current = base
            setLogLevelState(base.logLevel)
          }
          if (
            hostAppearanceRef.current === next &&
            ('memoryOptimization' in patch ||
              'hideOnLaunch' in patch ||
              'toastPosition' in patch ||
              'closeBehavior' in patch ||
              'windowFrame' in patch ||
              'windowRadius' in patch ||
              'logRetentionDays' in patch)
          ) {
            hostAppearanceRef.current = base
            setMemory(base.memoryOptimization)
            setHideOnLaunch(base.hideOnLaunch ?? true)
            setToastPosition(base.toastPosition ?? 'center')
            setCloseBehavior(base.closeBehavior ?? 'ask')
            setWindowFrame(base.windowFrame)
            setWindowRadius(base.windowRadius)
            setLogRetentionDays(base.logRetentionDays ?? 30)
          }
          notify(t('error.actionFailed'), { dismissible: true })
          console.warn('外观设置写入宿主失败', error)
        })
      const pending = pendingBackgroundSave.current
      if (pending) {
        pending.patch = { ...pending.patch, ...patch }
        return
      }
      if (base.backgroundKind === 'none' && next.backgroundKind !== 'none') {
        // 原生模糊清除前先让 WebView 绘制不透明画布，避免桌面短暂透出。
        const queued = { base, patch, frame: 0 }
        pendingBackgroundSave.current = queued
        queued.frame = requestAnimationFrame(() => {
          queued.frame = requestAnimationFrame(() => {
            pendingBackgroundSave.current = null
            const latest = { ...queued.base, ...queued.patch }
            hostAppearanceRef.current = latest
            save(queued.base, latest, queued.patch)
          })
        })
        return
      }
      save(base, next, patch)
    },
    [desktop, t, applyAppearance],
  )

  /**
   * 扫描本机已安装的 P 社游戏并合并入库。
   * 启动时的静默扫描不播报「没有发现」，手动扫描会给结果反馈。
   */
  const scanGames = useCallback(
    async (notifyWhenNone = true) => {
      if (!canScanGames || scanningRef.current) return
      scanningRef.current = true
      setScanning(true)
      try {
        const fresh = await detectParadoxGames()
        if (fresh.length > 0) {
          // 宿主已保存扫描结果，事件可能早于命令结果到达。
          setApps((current) => {
            const known = new Set(current.map((item) => item.executablePath.toLowerCase()))
            return [
              ...current,
              ...fresh.filter((item) => !known.has(item.executablePath.toLowerCase())),
            ]
          })
          notify(
            fresh.length === 1
              ? t('toast.importedOne').replace('{name}', fresh[0].name)
              : t('toast.importedMany').replace('{count}', String(fresh.length)),
          )
        } else if (notifyWhenNone) {
          notify(t('toast.noNewGames'), { tone: 'info' })
        }
      } catch (error) {
        notify(errorMessage(error), { dismissible: true })
      } finally {
        scanningRef.current = false
        setScanning(false)
      }
    },
    [canScanGames, errorMessage, t],
  )

  useEffect(() => {
    let disposed = false
    const rememberedSelection = readSelectedGame()
    const wallpaper = restoreWallpaper(() => disposed)
    const configPath = desktop
      ? getConfigPath().catch((error: unknown) => {
          console.warn('读取配置目录失败', error)
          return ''
        })
      : Promise.resolve('')
    const pluginPaths = desktop
      ? takePendingPluginPaths().catch((error: unknown) => {
          console.warn('读取待打开插件路径失败', error)
          return []
        })
      : Promise.resolve([])
    ;(async () => {
      try {
        const loaded = await loadApps()
        if (disposed) return
        setApps(loaded)
        if (rememberedSelection && loaded.some((item) => item.name === rememberedSelection)) {
          setSelectedName(rememberedSelection)
        } else if (rememberedSelection) {
          writeSelectedGame(null)
        }
      } catch (error) {
        // 宿主不可用或配置损坏时保持空列表，错误经提示条告知
        if (!disposed) notify(errorMessage(error), { dismissible: true })
      }
      if (disposed) return
      if (accountAccepted) void initializeAccount()

      // 宿主是外观权威：首次拉取整份设置并增量同步到现有 state 与 DOM。
      // 浏览器预览下降级继续用 localStorage 首帧缓存。
      if (desktop) {
        try {
          const appearance = await loadAppearance()
          if (!disposed && appearance) applyAppearance(appearance)
        } catch {
          // 拉取失败时沿用 localStorage 首帧缓存，后续由 appearance.changed 校正
        }
      }

      const [, path, pendingPlugins] = await Promise.all([wallpaper, configPath, pluginPaths])
      if (disposed) return
      setConfigPath(path)
      if (pendingPlugins.length > 0) {
        setPluginOpenRequests((count) => count + 1)
      }
      setStartupReady(true)

      // 首次进入静默扫一次：找到就自动入库，找不到不打扰
      if (desktop && readScanOnStart()) void scanGames(false)
    })()

    // 总线订阅与首次拉取并行：后续刷新走事件。
    const unlisten: (() => void)[] = []
    // 双击 .mslplugin（或第二实例转交 argv）时弹出插件面板：
    // 插件分区挂载后自行读取安装队列。
    for (const subscription of [
      onAppsChanged((items) => {
        if (!disposed) setApps(toLauncherApps(items))
      }),
      onAppearanceChanged((appearance) => {
        if (!disposed) applyAppearance(appearance)
      }),
      onPluginOpenRequested(() => {
        if (!disposed) setPluginOpenRequests((count) => count + 1)
      }),
    ]) {
      void subscription
        .then((unsubscribe) => {
          // StrictMode 的首次清理可能早于宿主返回订阅句柄。
          if (disposed) unsubscribe()
          else unlisten.push(unsubscribe)
        })
        .catch((error: unknown) => console.warn('订阅宿主事件失败', error))
    }
    return () => {
      disposed = true
      unlisten.forEach((unsubscribe) => unsubscribe())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const openPluginSettings = useCallback(() => {
    if (preferencesRef.current && !preferencesRef.current.confirmLeave()) return
    setSettingsSection('plugins')
    requestView('settings')
  }, [requestView])

  useEffect(() => {
    if (startupBlocking || startupNoticeOpen || pluginOpenRequests === handledPluginOpen.current)
      return
    handledPluginOpen.current = pluginOpenRequests
    openPluginSettings()
  }, [startupBlocking, startupNoticeOpen, pluginOpenRequests, openPluginSettings])

  /**
   * 首帧使用本地缓存，静默续期时按宿主错误码更新账户入口。
   * 账户模块缺席或网络失联都不应影响主界面加载。
   */
  async function initializeAccount() {
    const cache = readAccountCache()
    if (cache?.signedIn) {
      setAccount({
        signedIn: true,
        userId: cache.profile?.userId ?? null,
        trustLevel: null,
        expiresAt: null,
        provider: null,
        remembered: true,
        rememberedEmail: cache.rememberedEmail,
      })
      const name = cache.profile?.displayName
      setAccountLabelSource(name ? { text: name } : { key: 'signedIn' })
      setAccountEmail(avatarEmail(cache.profile?.email, cache.rememberedEmail))
    }

    try {
      const state = (await restoreAccount()) ?? (await getAccountState())
      setAccount(state)
      // 宿主说没登录就以宿主为准，别让缓存摆出一个假头像
      if (!state?.signedIn) {
        setAccountLabelSource({ key: 'signIn' })
        setAccountEmail(null)
      } else {
        // 首启没有缓存：用宿主记住的登录邮箱拼头像，不为一个头像再发一次 profile 请求
        setAccountEmail(
          avatarEmail(
            cache?.profile?.userId === state.userId ? cache?.profile?.email : null,
            state.rememberedEmail,
          ),
        )
        // 缓存缺席时也没有昵称，文案从「登录账户」纠正为「已登录」，与真实登录态一致
        setAccountLabelSource((current) => ('text' in current ? current : { key: 'signedIn' }))
      }
    } catch (error) {
      const code = accountUnavailableCode(error)
      if (code) {
        setAccountUnavailable(code)
        setAccount(null)
        setAccountEmail(null)
        setAccountLabelSource({ key: 'unavailable' })
        return
      }
      console.warn('恢复登录状态失败', error)
    } finally {
      setRestoringAccount(false)
    }
  }

  /**
   * 全局键：都只在「没有浮层、焦点不在输入框」时生效，
   * 避免和对话框的 Esc、列表的上下键抢同一批按键。
   */
  function onGlobalKey(event: KeyboardEvent) {
    if (
      event.defaultPrevented ||
      event.repeat ||
      !startupReady ||
      startupBlocking ||
      startupNoticeOpen
    )
      return
    if (accountOpen) return
    if (document.querySelector('.dialog:not([hidden])')) return

    if (preferencesName && !modsGameName) {
      if (
        event.key === 'Escape' &&
        !event.isComposing &&
        !document.querySelector('[role="menu"][data-state="open"]')
      ) {
        event.preventDefault()
        if (event.target instanceof HTMLInputElement) event.target.blur()
        if (!preferencesRef.current || preferencesRef.current.confirmLeave())
          exitGamePage(() => setPreferencesName(null))
      }
      return
    }
    if (event.key === 'Escape') {
      if (
        modsGameName === null &&
        view !== 'library' &&
        (!modsRef.current || modsRef.current.confirmLeave())
      ) {
        event.preventDefault()
        goBack()
      }
      return
    }

    // mods 全屏弹窗开着时主界面的快捷键全部让位（Esc 由 ModsView 自己处理）
    if (modsGameName !== null || view !== 'library' || displayedView !== 'library') return

    const focusIdle = document.activeElement === null || document.activeElement === document.body
    if (!focusIdle) return

    if (event.key === 'Enter' && selected) {
      event.preventDefault()
      void onLaunch(selected)
      return
    }
  }

  useEffect(() => {
    function onFocus() {
      setWindowFocused(true)
    }
    function onBlur() {
      setWindowFocused(false)
    }
    window.addEventListener('keydown', onGlobalKey)
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', onBlur)
    window.addEventListener('pointermove', onFocus, { passive: true })
    window.addEventListener('pointerdown', onFocus, { passive: true })
    return () => {
      window.removeEventListener('keydown', onGlobalKey)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('pointermove', onFocus)
      window.removeEventListener('pointerdown', onFocus)
    }
    // 依赖带全：onGlobalKey 读到的浮层与选中状态要跟渲染一致。
    // onGlobalKey 是渲染期重建的闭包，本身进依赖会让监听每次都重绑；
    // 它读到的状态已全部列在下面，等价于按内容依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    accountOpen,
    modsGameName,
    view,
    displayedView,
    selected,
    launching,
    running,
    startupReady,
    startupBlocking,
    startupNoticeOpen,
    preferencesName,
    goBack,
  ])

  function onSelect(name: string | null, keepGamePage = false) {
    if (preferencesRef.current && !preferencesRef.current.confirmLeave()) return
    if (modsGameName !== null && modsRef.current && !modsRef.current.confirmLeave()) return
    setPreferencesName(keepGamePage && preferencesName ? name : null)
    setSelectedName(name)
    writeSelectedGame(name)
    persistAppearance({ selectedGame: name ?? '' })
    setView('library')
  }

  function collapseSidebar() {
    sidebarRef.current?.collapse()
  }

  function onScrimWheel(event: React.WheelEvent<HTMLDivElement>): void {
    if (!event.deltaY || event.ctrlKey) return
    const scroller = settingsScrollRef.current ?? mainRef.current
    if (!scroller) return
    // 遮罩与主区是兄弟节点，默认滚轮事件不会进入主区。
    collapseSidebar()
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroller.clientHeight : 1
    scroller.scrollTop += event.deltaY * scale
  }

  function launchSelected() {
    const app = selected
    if (app) void onLaunch(app)
  }

  /** 账户页做过的任何变更都会广播回来，标题栏文案直接吃缓存，不再单独请求 */
  function onAccountChanged(state: AccountState | null) {
    setAccount(state)
    if (!state?.signedIn) {
      setAccountLabelSource({ key: 'signIn' })
      setAccountEmail(null)
      return
    }
    const cache = readAccountCache()
    const name = cache?.profile?.displayName
    setAccountLabelSource(name ? { text: name } : { key: 'signedIn' })
    setAccountEmail(
      avatarEmail(
        cache?.profile?.userId === state.userId ? cache?.profile?.email : null,
        state.rememberedEmail,
      ),
    )
  }

  const [resume, setResume] = useState<{ game: LauncherApp; save: ResumeSave } | null>(null)
  const [recentChoice, setRecentChoice] = useState<{
    name: string
    latestAt: number
    latestName: string
  } | null>(null)
  const latest = recentGames[0]
  const recentEntry =
    (recentChoice &&
    recentChoice.latestAt === latest?.at &&
    recentChoice.latestName === latest.app.name
      ? recentGames.find((entry) => entry.app.name === recentChoice.name)
      : undefined) ?? latest
  const resumeGame = selected ?? (isHome ? recentEntry?.app : undefined)
  const canQueryResume =
    startupReady &&
    !startupBlocking &&
    (isHome || (showSaves && preferencesName === selected?.name)) &&
    sharedConfig &&
    !!resumeGame &&
    !running.includes(resumeGame.name) &&
    launching === null
  useEffect(() => {
    if (
      !hasCommandTransport() ||
      !canQueryResume ||
      !resumeGame ||
      !/(?:^|[/\\])hoi4\.exe$/i.test(resumeGame.executablePath)
    )
      return
    let current = true
    let queryId = 0
    const game = resumeGame
    function refreshResume() {
      const id = ++queryId
      void gameResumeTarget(game.name).then(
        (save) => {
          if (current && id === queryId) setResume(save ? { game, save } : null)
        },
        () => {
          if (current && id === queryId) setResume(null)
        },
      )
    }
    refreshResume()
    window.addEventListener('focus', refreshResume)
    return () => {
      current = false
      window.removeEventListener('focus', refreshResume)
      setResume(null)
    }
  }, [canQueryResume, resumeGame, preferencesName])

  function openGamePage(page: typeof gamePage) {
    if (selected)
      enterGamePage(() => {
        setGamePage(page)
        setPreferencesName(selected.name)
      }, page === 'settings')
  }
  const resumeSave = canQueryResume && resume && resume.game === resumeGame ? resume.save : null
  const resumeButton = resumeGame && resumeSave && (
    <div ref={enterResumeButton} className="home-action-bar home-save-row">
      <Btn
        className="home-resume-btn"
        variant="ghost"
        disabled={switchingConfig}
        title={resumeSave.name}
        aria-label={t('saves.resumeNamed').replace('{name}', resumeSave.name)}
        onClick={() => void onLaunch(resumeGame, undefined, resumeSave)}
      >
        <Icon name="history" size={20} />
        <span>
          <strong>{t('saves.resume')}</strong>
          <small>{resumeSave.title.trim() || resumeSave.name}</small>
        </span>
      </Btn>
    </div>
  )
  const gameSections = [
    { id: 'info' as const, label: 'sessions.title' },
    ...(hasSaves ? [{ id: 'saves' as const, label: 'sessions.saves' }] : []),
    ...(hasDlc ? [{ id: 'dlc' as const, label: 'sessions.dlc' }] : []),
    ...(hasMods ? [{ id: 'mods' as const, label: 'sessions.mods' }] : []),
  ]
  if (
    preferencesName &&
    (gamePage === 'settings' ? !hasPreferences : !gameSections.some((item) => item.id === gamePage))
  )
    setGamePage('info')
  const gamePanel = useGamePanel(
    preferencesName,
    gameSections.findIndex((item) => item.id === gamePage),
  )
  const openHistory = useEffectEvent((name: string) => {
    if (!apps.some((item) => item.name === name)) return
    if (preferencesRef.current && !preferencesRef.current.confirmLeave()) return
    if (modsRef.current && !modsRef.current.confirmLeave()) return
    setView('library')
    setSelectedName(name)
    writeSelectedGame(name)
    persistAppearance({ selectedGame: name })
    setGamePage('info')
    setPreferencesName(name)
  })
  const showSummary = useEffectEvent((name: string, startedAt: number) => {
    void gameSessions(name)
      .then((rows) => {
        const row = rows.find((r) => r.startedAt === startedAt)
        if (!row) return
        notify(
          `${name} · ${playTime(row.durationMs, t)}${row.achievements.length ? ' · ' + t('sessions.earned') + ' ' + row.achievements.length : ''}`,
          {
            tone: 'info',
            duration: 9000,
            action: { label: t('sessions.view'), run: () => openHistory(name) },
          },
        )
      })
      .catch(console.warn)
  })
  useEffect(() => {
    if (!desktop) return
    const pending = new Map<string, number>()
    const flush = () => {
      if (document.hidden) return
      for (const [name, time] of pending) showSummary(name, time)
      pending.clear()
    }
    const listener = onSessionsChanged(({ name, startedAt, finished }) => {
      if (finished) {
        pending.set(name, startedAt)
        flush()
      }
    })
    document.addEventListener('visibilitychange', flush)
    return () => {
      document.removeEventListener('visibilitychange', flush)
      void listener.then((stop) => stop()).catch(console.warn)
    }
  }, [desktop])

  const { checkLaunch, healthDialog } = useLaunchHealth(
    navigationEntry,
    selectedName,
    preferencesName,
    gamePage,
  )

  async function onLaunch(app: LauncherApp, modpack?: string, resume?: ResumeSave) {
    if (launchPending.current || running.includes(app.name)) return
    if (!sharedConfig || switchingConfig) {
      notify(t('error.gameConfigUnverified'), { dismissible: true })
      return
    }
    launchPending.current = true

    setFailedLaunch(null)
    setLaunching(app.name)
    const startedAt = Date.now()
    try {
      if (desktop) {
        if (!launchQueue.ready) {
          notify(t('error.actionFailed'), { tone: 'error' })
          return
        }
        if (!(await startTask(app.name, developerMode, modpack, resume, app.instanceId))) return
      } else {
        if (!(await checkLaunch(app.name, modpack))) return
        await launchApp(
          app.name,
          modpack,
          developerMode,
          resume && { name: resume.name, revision: resume.revision },
        )
        recordLaunch(app.name)
      }

      const elapsed = Date.now() - startedAt
      if (elapsed < MIN_LAUNCH_FEEDBACK) {
        await new Promise((resolve) => setTimeout(resolve, MIN_LAUNCH_FEEDBACK - elapsed))
      }
    } catch (error) {
      setFailedLaunch(app.name)
      notify(errorMessage(error, { name: app.name }), { dismissible: true })
    } finally {
      launchPending.current = false
      setLaunching(null)
    }
  }

  function showTheme(value: Theme) {
    setThemeState(value)
    document.documentElement.dataset.theme = value
    try {
      localStorage.setItem(THEME_KEY, value)
    } catch {
      // 存不下只影响下次启动的默认值，不影响当前切换
    }
  }

  function setThemeFromControl(value: Theme, origin: HTMLElement) {
    if (value === theme && !followSystem) return
    // 揭示期间标题栏继续显示发起时的主题图标，传给 CSS 选择器。
    document.documentElement.dataset.themeFrom = theme
    revealAppearance('theme', origin, () => {
      setFollowSystem(false)
      showTheme(value)
      persistAppearance({ theme: value })
    })
  }

  function setAccent(value: string) {
    const normalized = writeAccent(value)
    setAccentState(normalized)
    persistAppearance({ accent: normalized })
  }

  function setMaterialFromControl(value: Material, origin: HTMLElement) {
    if (value === material) return
    revealAppearance('material', origin, () => {
      setMaterialState(value)
      persistAppearance({ material: value })
    })
  }

  function setBackground(value: BackgroundSettings) {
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
  }

  function setHomeCopy(patch: Partial<HomeCopy>) {
    const normalized = writeHomeCopy({ ...homeCopy, ...patch })
    setHomeCopyState(normalized)
    persistAppearance({ homeTitle: normalized.title, homeTagline: normalized.tagline })
  }

  function resetHomeCopy() {
    clearHomeCopy()
    setHomeCopyState({ title: '', tagline: '' })
    persistAppearance({ homeTitle: '', homeTagline: '' })
  }

  async function changeConfigSource(shared: boolean) {
    if (switchingConfig || launchPending.current) return
    setSwitchingConfig(true)
    try {
      await setGameConfigShared(shared)
      setSharedConfig(shared)
    } catch (error) {
      notify(errorMessage(error), { dismissible: true })
    } finally {
      setSwitchingConfig(false)
    }
  }

  function setScanOnStart(value: boolean, save = true) {
    setScanOnStartState(value)
    try {
      localStorage.setItem(SCAN_ON_START_KEY, value ? '1' : '0')
    } catch {
      // 记不住只影响下次启动
    }
    if (save) persistAppearance({ scanOnStart: value })
  }

  function setLogLevel(value: string) {
    setLogLevelState(value)
    persistAppearance({ logLevel: value })
  }

  function setWallpaperObjectUrl(blob: Blob | null) {
    if (wallpaperObjectUrl.current) {
      URL.revokeObjectURL(wallpaperObjectUrl.current)
      wallpaperObjectUrl.current = null
    }
    const next = blob ? URL.createObjectURL(blob) : null
    setWallpaperUrl(next)
    wallpaperObjectUrl.current = next
  }

  async function restoreWallpaper(isDisposed: () => boolean) {
    try {
      const blob = await loadWallpaper()
      if (blob && !isDisposed()) setWallpaperObjectUrl(blob)
    } catch (error) {
      console.warn('读取自定义背景失败', error)
    }
  }

  async function onBackgroundFile(file: File) {
    if (file.type && !file.type.startsWith('image/')) {
      notify(t('settings.background.invalid'), { tone: 'error' })
      return
    }
    if (file.size > MAX_WALLPAPER_BYTES) {
      notify(t('settings.background.tooLarge'), { tone: 'error' })
      return
    }
    try {
      await saveWallpaper(file)
      setWallpaperObjectUrl(file)
      setBackground({ ...background, kind: 'image' })
    } catch (error) {
      console.warn('保存自定义背景失败', error)
      notify(t('settings.background.saveFailed'), { tone: 'error' })
    }
  }

  async function removeBackground() {
    try {
      await clearWallpaper()
    } catch (error) {
      console.warn('清除自定义背景失败', error)
    }
    setWallpaperObjectUrl(null)
    if (background.kind === 'image') setBackground({ ...background, kind: 'grid' })
  }

  function recordLaunch(name: string) {
    const at = Date.now()
    const next = latestLaunches([{ name, at }, ...launches])
    setLaunches(next)
    cacheLaunches(next)
  }

  function setDeveloperMode(enabled: boolean) {
    try {
      localStorage.setItem('meetstar.developer-mode', String(enabled))
      setDeveloperModeState(enabled)
    } catch (error) {
      notify(t('error.actionFailed'), { dismissible: true })
      console.warn('保存调试模式失败', error)
    }
  }

  async function copyBuildInfo() {
    const channel = t(`release.channels.${__APP_RELEASE_CHANNEL__}`)
    const commit =
      __APP_COMMIT__ === 'unknown' ? t('settings.about.commitUnavailable') : __APP_COMMIT__
    try {
      const lines = [
        `MeetStar Launcher v${__APP_VERSION__} (${channel})`,
        `${t('settings.about.commit')} ${commit}`,
      ]
      if (__APP_DIRTY__) lines.push(t('settings.about.dirty'))
      await navigator.clipboard.writeText(lines.join('\n'))
      notify(t('release.developer.copySuccess'))
      return true
    } catch {
      notify(t('release.developer.copyFailed'), { dismissible: true })
      return false
    }
  }

  return (
    <div
      ref={frameRef}
      inert={startupBlocking}
      data-background-kind={background.kind}
      className={`window${isHome ? ' is-home' : ''}${isTransparentHome ? ' is-home-transparent' : ''}${hasPageSurfaces ? ' has-page-surfaces' : ''}${windowFocused ? '' : ' is-inactive'}`}
      style={{ '--chrome-opacity': `${chromeOpacity}%` } as React.CSSProperties}
    >
      {/* 透明档的半透底色：单独一层，未显示游戏背景时也生效 */}
      <div className="surface-veil" style={{ opacity: surfaceVeil }} />
      {showBackground && (
        <div
          className={`backdrop${hasBackdrop ? ' has-backdrop' : ''}${showTransparentArtwork ? ' backdrop-game-bounds' : ''}`}
          style={showTransparentArtwork ? { opacity: background.opacity / 100 } : undefined}
        >
          {hasBackdrop && (
            <div
              className={`backdrop-image${clipGridArtwork ? ' backdrop-game-bounds' : ''}`}
              style={backdropStyle}
            >
              <div ref={layersRef} aria-hidden="true" />
              <div className="backdrop-shade" />
              {isHome && !showTransparentArtwork && (
                <div className="home-scrim" aria-hidden="true" />
              )}
            </div>
          )}
        </div>
      )}

      <TitleBar
        systemFrame={windowFrame === 'system'}
        radius={windowFrame === 'custom' ? windowRadius : null}
        accountLabel={accountLabel}
        accountTip={accountTip}
        accountAvailable={accountUnavailable === null}
        accountSignedIn={accountSignedIn}
        accountEmail={accountEmail}
        accountInitial={accountInitial}
        accountActive={accountOpen}
        theme={theme}
        onAccount={(origin) => {
          if (startupBlocking) return
          if (!accountOpen) anchorDrawer(document.getElementById('account-drawer'), origin)
          setAccountOpen((open) => !open)
        }}
        onToggleTheme={(origin) =>
          setThemeFromControl(theme === 'light' ? 'dark' : 'light', origin)
        }
      />

      <div className="body">
        <Sidebar
          ref={sidebarRef}
          homeActive={view === 'library'}
          collectionActive={view === 'collection'}
          settingsActive={view === 'settings'}
          downloadsActive={view === 'downloads'}
          onDownloads={() => requestView('downloads')}
          recentGames={startupReady ? sidebarGames : []}
          loading={!startupReady}
          selectedName={selected?.name ?? null}
          onSelectGame={(name) => onSelect(name, true)}
          onHome={() => onSelect(null)}
          onCollection={() => requestView('collection')}
          onSettings={() => requestView('settings')}
        />

        <main className="main" data-mod-density={density} ref={mainRef} onClick={collapseSidebar}>
          <div
            ref={stageRef}
            inert={viewLeaving}
            className={`view-stage${viewLeaving ? ' is-leaving' : ''}`}
          >
            {!startupReady && displayedView !== 'collection' && (
              // collection 视图的骨架由 LibraryView 按 loading 属性自己渲染
              <div
                className={`startup-skeleton${displayedView === 'library' ? ' is-home' : ''}`}
                role="status"
              >
                <SkeletonGroup shapes={STARTUP_SHAPES[displayedView]} aria-busy="true" />
                <span className="visually-hidden">{t('common.loading')}</span>
              </div>
            )}

            {startupReady && displayedView === 'settings' && (
              <SettingsView
                scrollRef={settingsScrollRef}
                section={settingsSection}
                onSelectSection={setSettingsSection}
                theme={theme}
                material={material}
                windowFrame={windowFrame}
                windowRadius={windowRadius}
                onUpdateFrame={(value) => {
                  setWindowFrame(value)
                  persistAppearance({ windowFrame: value })
                }}
                onPreviewRadius={(value) => {
                  setWindowRadius(value)
                  void previewWindowRadius(value).catch((error) =>
                    console.warn('预览窗口圆角失败', error),
                  )
                }}
                onSaveRadius={(value) => persistAppearance({ windowRadius: value })}
                accent={accent}
                background={background}
                wallpaperUrl={wallpaperUrl}
                homeTitle={homeCopy.title}
                homeTagline={homeCopy.tagline}
                configPath={configPath}
                desktop={desktop}
                scanning={scanning}
                gameCount={apps.length}
                running={running}
                sharedConfig={sharedConfig}
                switchingConfig={switchingConfig || !!launching}
                onConfigChange={changeConfigSource}
                gameNames={apps.map((app) => app.name)}
                scanOnStart={scanOnStart}
                memorySettings={<MemorySettings value={memory} onChange={saveMemory} />}
                hideOnLaunch={hideOnLaunch}
                toastPosition={toastPosition}
                onHideOnLaunch={(value) => {
                  setHideOnLaunch(value)
                  persistAppearance({ hideOnLaunch: value })
                }}
                onToastPosition={(value) => {
                  setToastPosition(value)
                  persistAppearance({ toastPosition: value })
                  notify(t('sessions.preview'), { tone: 'info' })
                }}
                closeBehavior={closeBehavior}
                onCloseBehaviorChange={(value) => {
                  setCloseBehavior(value)
                  persistAppearance({ closeBehavior: value })
                }}
                logRetentionDays={logRetentionDays}
                onRetentionChange={(days) => persistAppearance({ logRetentionDays: days })}
                onUpdateTheme={setThemeFromControl}
                density={density}
                followSystem={followSystem}
                onDensity={(value) => {
                  setDensity(value)
                  persistAppearance({ modListDensity: value })
                }}
                onPreset={(preset, origin) => {
                  document.documentElement.dataset.themeFrom = theme
                  revealAppearance('theme', origin, () => {
                    setFollowSystem(preset.theme === 'system')
                    showTheme(
                      preset.theme === 'system'
                        ? window.matchMedia?.('(prefers-color-scheme: dark)').matches
                          ? 'dark'
                          : 'light'
                        : preset.theme,
                    )
                    setAccentState(writeAccent(preset.accent))
                    setMaterialState(preset.material)
                    persistAppearance(preset)
                  })
                }}
                onUpdateMaterial={setMaterialFromControl}
                onPreviewAccent={setAccentState}
                onPreviewBackground={setBackgroundState}
                onUpdateAccent={setAccent}
                onUpdateBackground={setBackground}
                onUpdateHomeTitle={(value) => setHomeCopy({ title: value })}
                onUpdateHomeTagline={(value) => setHomeCopy({ tagline: value })}
                onResetHomeCopy={resetHomeCopy}
                onUpdateScanOnStart={setScanOnStart}
                developerMode={developerMode}
                onUpdateDeveloperMode={setDeveloperMode}
                onOpenFolder={() => void openConfigFolder()}
                onScan={() => void scanGames()}
                onBackgroundFile={(file) => void onBackgroundFile(file)}
                onRemoveBackground={() => void removeBackground()}
              />
            )}

            {displayedView === 'collection' && (
              <LibraryView
                selectedName={selected?.name}
                apps={apps}
                scanning={scanning}
                canScan={canScanGames}
                loading={!startupReady}
                running={running}
                launching={launching}
                onSelect={onSelect}
                onScan={() => void scanGames()}
              />
            )}

            {startupReady && displayedView === 'downloads' && (
              <Suspense
                fallback={<SkeletonGroup shapes={STARTUP_SHAPES.downloads} aria-busy="true" />}
              >
                <DownloadsView errorMessage={errorMessage} launches={launchQueue} />
              </Suspense>
            )}

            {startupReady && displayedView === 'library' && preferencesName && selected && (
              <div
                className={
                  gamePage === 'settings' ? 'game-settings-page' : 'settings game-management'
                }
              >
                {gamePage !== 'settings' && (
                  <header className="settings-head">
                    <GamepadIcon size={24} />
                    <h1 className="page-title" title={preferencesName}>
                      {preferencesName}
                    </h1>
                  </header>
                )}
                <div className={gamePage === 'settings' ? undefined : 'settings-layout'}>
                  {gamePage !== 'settings' && (
                    <SectionNav section={gamePage} label={preferencesName}>
                      {gameSections.map((item) => (
                        <Btn
                          variant="ghost"
                          onClickCapture={playButtonRipple}
                          data-section={item.id}
                          aria-controls="game-panel"
                          key={item.id}
                          aria-current={gamePage === item.id ? 'page' : undefined}
                          onPointerEnter={(event) => {
                            if (event.pointerType === 'mouse') playSettingsIcon(event.currentTarget)
                          }}
                          onClick={(event) => {
                            playSettingsIcon(event.currentTarget)
                            if (
                              gamePage === item.id ||
                              (preferencesRef.current && !preferencesRef.current.confirmLeave()) ||
                              (modsRef.current && !modsRef.current.confirmLeave())
                            )
                              return
                            setGamePage(item.id)
                          }}
                        >
                          <GameSectionIcon section={item.id} />
                          <span>{t(item.label)}</span>
                        </Btn>
                      ))}
                    </SectionNav>
                  )}
                  <div
                    ref={gamePanel}
                    id="game-panel"
                    key={JSON.stringify([preferencesName, gamePage])}
                    className={gamePage === 'settings' ? undefined : 'game-panel'}
                  >
                    <Suspense
                      fallback={
                        <>
                          {gamePage === 'settings' && (
                            <div
                              className="preferences-heading preferences-loading"
                              aria-hidden="true"
                            >
                              <Btn variant="ghost" disabled>
                                <Icon name="chevron-right" size={17} />
                              </Btn>
                              <Icon name="settings" size={22} />
                              <h1 className="page-title">{t('home.preferences')}</h1>
                            </div>
                          )}
                          <SkeletonGroup shapes={STARTUP_SHAPES.settings} aria-busy="true" />
                        </>
                      }
                    >
                      {gamePage === 'info' ? (
                        <PlayHistory
                          key={preferencesName}
                          executablePath={selected.executablePath}
                          version={gameVersionLabel}
                          steamAppId={adapter?.steamAppId}
                          name={preferencesName}
                          onBack={() => exitGamePage(() => setPreferencesName(null))}
                        />
                      ) : modsGame ? (
                        <ActiveModsView
                          deepAnalysis={activeAdapter?.deepAnalysis === true}
                          missions={activeAdapter?.gameId === 'eu4'}
                          stellaris={activeAdapter?.gameId === 'stellaris'}
                          cities={activeAdapter?.gameId === 'cities_skylines'}
                          ref={modsRef}
                          onLaunchCurrent={() => void onLaunch(modsGame)}
                          onTasks={() => {
                            requestView('downloads')
                          }}
                          key={modsGame.name}
                          game={modsGame.name}
                          running={running.includes(modsGame.name)}
                          launching={launching !== null}
                          onBack={() => exitGamePage(() => setPreferencesName(null))}
                          onLaunch={(pack) => void onLaunch(modsGame, pack)}
                          errorMessage={(error) => errorMessage(error, { name: modsGame.name })}
                        />
                      ) : showSaves ? (
                        <GameSavesView
                          key={JSON.stringify([preferencesName, selected.executablePath])}
                          ref={preferencesRef}
                          name={preferencesName}
                          running={running.includes(preferencesName)}
                          resume={
                            canQueryResume && resume?.game === selected ? resume.save : undefined
                          }
                          launching={selectedBusy}
                          onLaunch={
                            !launching && !switchingConfig
                              ? () => void onLaunch(selected)
                              : undefined
                          }
                          onResume={
                            sharedConfig && !switchingConfig && !launching
                              ? (save) => void onLaunch(selected, undefined, save)
                              : undefined
                          }
                          onBack={() => exitGamePage(() => setPreferencesName(null))}
                        />
                      ) : gamePage === 'dlc' || cities ? (
                        <GameOptionsView
                          memorySettings={
                            gamePage === 'settings' && (
                              <>
                                <Instances
                                  game={selected}
                                  apps={apps}
                                  busy={!!launching || running.includes(preferencesName)}
                                  canLeave={() => preferencesRef.current?.confirmLeave() ?? true}
                                  select={(name) => onSelect(name, true)}
                                />
                                <MemorySettings
                                  game={selected.instanceId ?? preferencesName}
                                  value={memory}
                                  onChange={saveMemory}
                                />
                              </>
                            )
                          }
                          key={JSON.stringify([
                            preferencesName,
                            selected.executablePath,
                            sharedConfig,
                          ])}
                          ref={preferencesRef}
                          name={preferencesName}
                          cities={cities}
                          shared={sharedConfig}
                          running={running.includes(preferencesName)}
                          onBack={() => exitGamePage(() => setPreferencesName(null))}
                        />
                      ) : (
                        <GamePreferencesView
                          memoryOnly={!hasDlc}
                          memorySettings={
                            <>
                              <Instances
                                game={selected}
                                apps={apps}
                                busy={!!launching || running.includes(preferencesName)}
                                canLeave={() => preferencesRef.current?.confirmLeave() ?? true}
                                select={(name) => onSelect(name, true)}
                              />
                              <MemorySettings
                                game={selected.instanceId ?? preferencesName}
                                value={memory}
                                onChange={saveMemory}
                              />
                            </>
                          }
                          key={JSON.stringify([
                            preferencesName,
                            selected.instanceId,
                            selected.executablePath,
                            sharedConfig,
                          ])}
                          ref={preferencesRef}
                          instanceId={selected.instanceId}
                          name={preferencesName}
                          developerMode={developerMode}
                          shared={sharedConfig}
                          running={running.includes(preferencesName)}
                          onBack={() => exitGamePage(() => setPreferencesName(null))}
                        />
                      )}
                    </Suspense>
                  </div>
                </div>
              </div>
            )}

            {startupReady && displayedView === 'library' && !preferencesName && (
              <div
                ref={homeLayoutRef}
                className={`home${selected ? ' home-game' : ''}${hasBackdrop ? ' on-backdrop' : ''}${startupBlocking ? ' home-awaiting-entrance' : ''}`}
              >
                <HomeMark
                  key={JSON.stringify([executablePath, locale])}
                  title={homeTitle}
                  tagline={homeTagline}
                  isGame={selected !== null}
                  executablePath={executablePath}
                  locale={locale}
                  version={selected ? gameVersionLabel : null}
                />
                {!selected && (
                  <>
                    <HomeWelcome
                      hasHistory={launches.length > 0}
                      name={
                        accountSignedIn && 'text' in accountLabelSource
                          ? accountLabelSource.text.trim()
                          : ''
                      }
                    />
                    {recentGames.length > 0 && (
                      <RecentCard
                        entries={recentGames}
                        current={recentEntry}
                        onSelect={(name) =>
                          setRecentChoice({
                            name,
                            latestAt: latest.at,
                            latestName: latest.app.name,
                          })
                        }
                        resumeButton={resumeButton}
                        launching={launching}
                        running={running}
                        failedLaunch={failedLaunch}
                        launch={onLaunch}
                      />
                    )}
                  </>
                )}
                {!modsGame && (
                  <SteamNews
                    key={
                      selected
                        ? JSON.stringify([selected.name, selected.executablePath])
                        : 'library'
                    }
                    apps={apps}
                    selected={selected}
                    lastPlayed={recentGames[0]?.app.name}
                    visible={!startupBlocking}
                  />
                )}
                {showHomeTip && (
                  <div ref={tipRef} className="home-tip" data-layout-motion>
                    <div className="home-tip-head">
                      <span className="home-tip-label">{t('home.tipsLabel')}</span>
                      <button
                        type="button"
                        className="icon-btn home-tip-next"
                        onClick={() => setTipNth((n) => n + 1)}
                        aria-label={t('home.tipsNext')}
                        title={t('home.tipsNext')}
                      >
                        <RefreshIcon />
                      </button>
                    </div>
                    <HomeTypedText text={homeTip} className="home-tip-text" />
                    <span key={homeTip} className="home-tip-progress" aria-hidden="true" />
                  </div>
                )}
                {selected && (
                  <div className="home-launch" data-layout-motion>
                    {hasSaves && resumeButton}
                    <div ref={gameActionsRef} className="home-action-bar home-mods-actions">
                      <LaunchButton
                        busy={selectedBusy}
                        failed={failedLaunch === selected.name}
                        running={selectedRunning}
                        disabled={launching !== null || selectedRunning}
                        label={launchText}
                        onLaunch={launchSelected}
                      >
                        {selectedBusy || selectedRunning ? launchText : t('menu.launch')}
                      </LaunchButton>
                      <span className="home-launch-divider" aria-hidden="true" />
                      <IconButton
                        className="game-management-btn"
                        icon="device-gamepad-2"
                        label={t('sessions.game')}
                        tooltipSide="top"
                        disabled={launching !== null}
                        onClick={() => openGamePage(gameSections[0].id)}
                      />
                      {hasPreferences && (
                        <IconButton
                          className="game-settings-btn"
                          icon="settings"
                          label={t('sessions.settings')}
                          tooltipSide="top"
                          disabled={launching !== null || selectedRunning}
                          onClick={() => openGamePage('settings')}
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </main>
        {developerMode && startupReady && !startupBlocking && !startupNoticeOpen && (
          <DebugPanel
            games={apps}
            running={running}
            level={logLevel}
            setLevel={setLogLevel}
            copy={copyBuildInfo}
            replay={() => requestView('library')}
          />
        )}

        {/* 侧栏展开时压在主区上的遮罩层：点它收起侧栏。
            显隐与能否接收点击由 main.css 的 :has() 规则决定，这里不判断展开状态 */}
        <div className="sb-scrim" onClick={collapseSidebar} onWheel={onScrimWheel} />
      </div>

      <AccountView
        open={accountOpen}
        restoring={restoringAccount}
        unavailableCode={accountUnavailable}
        onClose={() => setAccountOpen(false)}
        onChanged={onAccountChanged}
      />

      {desktop ? launchQueue.dialog : healthDialog}
      <ModalDialog
        open={!!diagnosticGame}
        title={t('diag.title') + ' · ' + (diagnosticGame?.name ?? '')}
        onClose={() => setDiagnosticName(null)}
      >
        {diagnosticGame && (
          <Diagnostics
            key={diagnosticGame.instanceId ?? diagnosticGame.name}
            game={diagnosticGame}
          />
        )}
      </ModalDialog>
      <ModalDialog
        open={closeOpen}
        compact
        tone="danger"
        icon="power"
        title={t('settings.closeBehavior.title')}
        onClose={() => {
          if (!closing) {
            setCloseRequests(0)
            setRememberClose(false)
          }
        }}
        footer={
          <>
            {!trayReady && (
              <Btn
                data-dialog-cancel
                disabled={closing}
                onClick={() => {
                  setCloseRequests(0)
                  setRememberClose(false)
                }}
              >
                {t('common.cancel')}
              </Btn>
            )}
            <Btn
              variant="danger-outline"
              disabled={closing}
              onClick={() => void completeClose('exit', rememberClose)}
            >
              {t('settings.closeBehavior.quit')}
            </Btn>
            {trayReady && (
              <Btn
                data-dialog-cancel
                variant="primary"
                disabled={closing}
                onClick={() => void completeClose('tray', rememberClose)}
              >
                {t('settings.closeBehavior.tray')}
              </Btn>
            )}
          </>
        }
      >
        <p>{t(trayReady ? 'settings.closeBehavior.hint' : 'settings.closeBehavior.unavailable')}</p>
        <label ref={attachCloseReminder} className="remember-close">
          <Checkbox
            checked={rememberClose}
            disabled={closing}
            onChange={(event) => setRememberClose(event.target.checked)}
          />
          {t('settings.closeBehavior.remember')}
        </label>
      </ModalDialog>
      <ModalDialog
        open={startupNoticeOpen}
        title={startupNotice}
        width={420}
        onClose={() => dismissStartupNotice(true)}
        footer={
          <Btn variant="primary" onClick={() => dismissStartupNotice(true)}>
            {t('common.close')}
          </Btn>
        }
      >
        <p>{t('release.startupCaution')}</p>
      </ModalDialog>

      {!startupBlocking && <ToastHost />}
    </div>
  )
}

export default function App() {
  const [needsConsent] = useState(() => !hasConsent('launcher'))
  const [accepted, setAccepted] = useState(!needsConsent)
  const stage = useStartupStage(accepted)
  const [previewed, setPreviewed] = useState(false)
  const [startupReady, setStartupReady] = useState(false)
  useEffect(() => {
    if (!needsConsent) return
    void previewStartup()
      .then(() => setPreviewed(true))
      .catch((error) => {
        console.warn('显示使用说明失败', error)
        setPreviewed(true)
      })
  }, [needsConsent])
  const startupBlocking = !useStartupExperience(startupReady, isDesktop())
  const showSplash = needsConsent ? !previewed : startupBlocking
  return (
    <LocaleProvider>
      {needsConsent && !showSplash && (!accepted || stage !== 'interface') && (
        <div className="window is-home consent-backdrop" inert>
          <div className="consent-bar">
            <SkeletonGroup shapes={['text']} />
          </div>
          <div className="body">
            <SkeletonGroup className="consent-rail" shapes={['circle', 'card', 'card', 'card']} />
            <main className="main">
              <div className="view-stage">
                <div className="home-welcome">
                  <SkeletonGroup shapes={['title', 'text']} />
                </div>
                <div className="home-quote">
                  <SkeletonGroup shapes={['text']} />
                </div>
                <div className="startup-skeleton is-home">
                  <SkeletonGroup shapes={STARTUP_SHAPES.library} />
                </div>
              </div>
            </main>
          </div>
        </div>
      )}
      {!accepted && !showSplash && (
        <ConsentDialog
          onAccept={() => {
            rememberConsent('launcher')
            setAccepted(true)
          }}
        />
      )}
      {accepted && stage === 'interface' && (
        <LauncherApp
          startupReady={startupReady}
          setStartupReady={setStartupReady}
          startupBlocking={startupBlocking}
        />
      )}
      {showSplash && <StartupScreen stage={stage} ready={needsConsent || startupReady} />}
    </LocaleProvider>
  )
}
