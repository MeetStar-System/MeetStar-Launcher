import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LocaleProvider, useLocale } from './i18n/react'
import { playFadeIn, useChangeTween, useEnter, useViewPresence } from './motion'
import TitleBar from './components/TitleBar'
import Sidebar from './components/Sidebar'
import type { SidebarHandle } from './components/Sidebar'
import GameFolder from './components/GameFolder'
import LibraryView from './components/LibraryView'
import SettingsView from './components/SettingsView'
import AccountView from './components/AccountView'
import AppEditDialog from './components/AppEditDialog'
import LogView from './components/LogView'
import PluginsView from './components/PluginsView'
import Btn from './components/ui/Btn'
import Icon from './components/ui/Icon'
import Menu from './components/ui/Menu'
import ModalDialog from './components/ui/ModalDialog'
import ToastHost from './components/ui/ToastHost'
import { notify } from './components/ui/toast'
import { SkeletonGroup } from './components/ui/Skeleton'
import type { MenuItem } from './components/ui/menu-types'
import {
  loadApps,
  saveApps,
  launchApp,
  detectParadoxGames,
  openConfigFolder,
  getConfigPath,
  loadAppearance,
  saveAppearance,
  isDesktop,
  IpcError,
} from './api/bridge'
import { onAppsChanged, onAppearanceChanged, onPluginOpenRequested } from './api/bus'
import {
  restoreAccount,
  getAccountState,
  isAccountUnavailable,
  type AccountState,
} from './api/account'
import { readAccountCache } from './api/accountCache'
import { isModuleAvailable, MODULE_ACCOUNTS } from './api/modules'
import { applyAccent, readAccent, writeAccent } from './appearance'
import {
  MAX_WALLPAPER_BYTES,
  clearWallpaper,
  loadWallpaper,
  readBackground,
  saveWallpaper,
  writeBackground,
  type BackgroundSettings,
} from './wallpaper'
import {
  clearHomeCopy,
  normalizeHomeCopy,
  readHomeCopy,
  writeHomeCopy,
  type HomeCopy,
} from './home-copy'
import { readSelectedGame, writeSelectedGame } from './selected-game'
import { errorCodeToKey, FALLBACK_ERROR_KEY } from './i18n/errorKeys'
import { attachResizeJelly } from './resize-jelly'
import { coverFor } from './game-covers'
import { requestArtwork } from './artwork'
import { requestGameVersion } from './game-version'
import type { AppearanceSettings, GameItem, LauncherApp } from './types'

type LaunchEvent = { name: string; at: number }
// library 是首页（选中游戏后同一页切背景与启动按钮）；collection 是独立的游戏库网格，两者互斥
type View = 'library' | 'collection' | 'settings'

type Theme = 'light' | 'dark'
type Material = 'acrylic' | 'frosted' | 'solid'

const THEME_KEY = 'meetstar.theme'
const SCAN_ON_START_KEY = 'meetstar.scanOnStart'
/** 启动记录：宿主是外观权威，本地仅作首帧缓存与浏览器预览降级 */
const LAUNCH_KEY = 'meetstar.launches'
const LEGACY_KEY = 'meetstar.last'
const MAX_EVENTS = 40

const GAME_COVER_DIM = 0.55
const HERO_DIM = 0.18
const COVER_FALLBACK_BLUR = 18
/** 启动再快也让忙碌态留足时间，否则用户看不到任何反馈 */
const MIN_LAUNCH_FEEDBACK = 420

function isLaunchEvent(value: unknown): value is LaunchEvent {
  if (typeof value !== 'object' || value === null) return false
  const event = value as { name?: unknown; at?: unknown }
  return typeof event.name === 'string' && typeof event.at === 'number' && event.at > 0
}

function readLaunches(): LaunchEvent[] {
  try {
    const raw = localStorage.getItem(LAUNCH_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return parsed.filter(isLaunchEvent).slice(0, MAX_EVENTS)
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

function readMaterial(): Material {
  const value = document.documentElement.dataset.material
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
 * 只覆盖界面里已有对应 setter 的字段，沿用 setTheme/setAccent/setBackground/
 * setHomeCopy/setScanOnStart 的既有写入路径（含 localStorage 首帧缓存），
 * 主题系统本身保持不变。material 与 surface 由宿主 CSS 变量管理，这里不动。
 */
function syncAppearance(
  appearance: AppearanceSettings,
  setters: {
    setTheme: (value: Theme) => void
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
  setters.setAccent(appearance.accent)
  setters.setBackground({
    kind: appearance.backgroundKind === 'image' ? 'image' : 'grid',
    dim: Math.min(Math.max(appearance.backgroundDim, 0), 80),
    blur: Math.min(Math.max(appearance.backgroundBlur, 0), 24),
  })
  setters.setHomeCopy(
    normalizeHomeCopy({ title: appearance.homeTitle, tagline: appearance.homeTagline }),
  )
  setters.setScanOnStart(appearance.scanOnStart)
  setters.setLogLevel(appearance.logLevel)
  setters.setSelectedName(appearance.selectedGame || null)
}

function LauncherApp() {
  const { t, locale } = useLocale()

  const [apps, setApps] = useState<LauncherApp[]>([])
  /** 首次拉取已结束：成功与失败都置 true，失败时保留空库并展示提示条，不留永久占位 */
  const [appsReady, setAppsReady] = useState(false)
  const desktop = isDesktop()
  const [view, setView] = useState<View>('library')
  const [selectedName, setSelectedName] = useState<string | null>(null)
  /** 宿主窗口是否在前台：失焦时把标题栏、侧栏和主视觉压暗一档 */
  const [windowFocused, setWindowFocused] = useState(true)

  const [dialogVisible, setDialogVisible] = useState(false)
  const [editing, setEditing] = useState<LauncherApp | null>(null)
  const [pendingDelete, setPendingDelete] = useState<LauncherApp | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; app: LauncherApp } | null>(null)

  /** 账户抽屉的开关（账户内容在 AccountView 内部，这里只管开合） */
  const [accountOpen, setAccountOpen] = useState(false)
  /** 日志查看面板的开关 */
  const [logOpen, setLogOpen] = useState(false)
  /** 插件管理面板的开关 */
  const [pluginsOpen, setPluginsOpen] = useState(false)
  /**
   * 宿主外观整份快照：get_appearance 与 appearance.changed 都写进这里，
   * 各 setter 只改这份快照的一个字段再整份回写宿主，界面不另建第二套设置语义。
   * 浏览器预览时为 null，写回降级为本地首帧缓存。
   */
  const hostAppearanceRef = useRef<AppearanceSettings | null>(null)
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
  /** 悬停提示。登录后按钮只剩头像，这里是唯一能读出「当前是哪个账户」的文字出口 */
  const accountTip = 'text' in accountLabelSource ? accountLabelSource.text : t('titlebar.account')
  /** 头像取自邮箱哈希；与文案分开存，昵称为空时头像仍然成立 */
  const [accountEmail, setAccountEmail] = useState<string | null>(null)
  const accountSignedIn = account?.signedIn === true
  const [accountAvailable, setAccountAvailable] = useState(true)

  const [configPath, setConfigPath] = useState('')

  /** 侧栏实例：只用来在主区被点击时调 collapse() */
  const sidebarRef = useRef<SidebarHandle>(null)

  /** 主区容器：窗口尺寸变化停稳后按增量播一次果冻回弹 */
  const mainRef = useRef<HTMLElement>(null)

  /** 正在启动的游戏名：侧栏行与首页启动按钮据此进入忙碌态，并忽略重复点击 */
  const [launching, setLaunching] = useState<string | null>(null)

  const [launches, setLaunches] = useState<LaunchEvent[]>(readLaunches)

  const [theme, setThemeState] = useState<Theme>(
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  )
  const [material] = useState<Material>(readMaterial)
  const [accent, setAccentState] = useState<string>(readAccent)
  const [background, setBackgroundState] = useState<BackgroundSettings>(readBackground)
  const [homeCopy, setHomeCopyState] = useState<HomeCopy>(readHomeCopy)
  const [scanOnStart, setScanOnStartState] = useState<boolean>(readScanOnStart)
  /**
   * 日志级别：宿主外观里持久化，首帧先用 info 占位。
   * 这是界面侧的显示值，真正的落盘阈值在宿主 `logging` 里，保存后立即生效。
   */
  const [logLevel, setLogLevelState] = useState<string>('info')
  /** 背景图的 object URL：图片本身在 IndexedDB，这里只留当前会话可用的地址 */
  const [wallpaperUrl, setWallpaperUrl] = useState<string | null>(null)
  const wallpaperObjectUrl = useRef<string | null>(null)
  /** 选中游戏的 Steam 库横版背景图（data URL）；加载失败保持 null，退回封面 */
  const [heroArtwork, setHeroArtwork] = useState<string | null>(null)
  const artworkRequest = useRef(0)
  /** 选中游戏安装目录声明的版本号；没有元数据时保持 null，首页不显示版本行 */
  const [gameVersion, setGameVersion] = useState<string | null>(null)
  const versionRequest = useRef(0)

  // 主题色一变就同步进 CSS 变量；首帧缓存由 index.html 的内联脚本读取
  useEffect(() => {
    applyAccent(theme, accent)
  }, [theme, accent])

  // 主区尺寸停稳后播一次果冻回弹：窗口拖拽、最大化/还原都落在同一条路径上
  useEffect(() => {
    const element = mainRef.current
    if (!element) return
    return attachResizeJelly(element)
  }, [])

  const takenNames = useMemo(() => apps.map((item) => item.name), [apps])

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

  /** 首页文字留空时回落到语言包，默认文案仍随界面语言切换 */
  const homeTitle = homeCopy.title || t('home.title')
  const homeTagline = homeCopy.tagline || t('home.tagline')

  /**
   * 切换游戏或界面语言时换背景图；动画期间不用旧图，先清空再等请求。
   * 请求带序号，快速连点时只接受最后一次的结果。
   */
  const executablePath = selected?.executablePath ?? null
  useEffect(() => {
    const request = ++artworkRequest.current
    setHeroArtwork(null)
    if (!desktop || !executablePath) return

    let cancelled = false
    void requestArtwork(executablePath, locale).then((dataUrl) => {
      if (!cancelled && request === artworkRequest.current) setHeroArtwork(dataUrl)
    })
    return () => {
      cancelled = true
    }
  }, [executablePath, locale, desktop])

  const hasWallpaper = background.kind === 'image' && !!wallpaperUrl

  /** 版本串统一带 v 前缀：EU4 的 rawVersion 自带 v，HoI4 的不带 */
  const gameVersionLabel = gameVersion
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
    setGameVersion(null)
    if (!desktop || !executablePath) return

    let cancelled = false
    void requestGameVersion(executablePath).then((version) => {
      if (!cancelled && request === versionRequest.current) setGameVersion(version)
    })
    return () => {
      cancelled = true
    }
  }, [executablePath, desktop])

  /** 游戏封面只在首页生效：切到游戏库或设置时仍用自定义背景 */
  const gameCover = view === 'library' && selected ? coverFor(selected.name) : null

  /** 横版库背景图只在首页生效；切到设置或游戏库时不抢自定义背景 */
  const heroImage = view === 'library' && heroArtwork ? heroArtwork : null

  /** 自定义背景优先，其次 Steam 横图，最后竖版封面 */
  const backdropImage = hasWallpaper ? wallpaperUrl : (heroImage ?? gameCover)

  const hasBackdrop = !!backdropImage

  /** 视图交叉淡入淡出：渲染用 displayed，键盘与侧栏状态仍读目标 view */
  const [displayedView, viewLeaving, stageRef] = useViewPresence(view)

  /** 背景图换源后从透明淡入，避免硬切；键为实际生效的图片地址 */
  const backdropRef = useChangeTween<HTMLDivElement>(backdropImage, (el) => playFadeIn(el, 0))

  /** 版本行出现时淡入：null→值的变化才播，首帧就带版本时不播 */
  const versionRef = useChangeTween<HTMLDivElement>(gameVersionLabel, (el) => playFadeIn(el, 0))

  /**
   * 没有横版图时封面仍会铺满整屏，但竖版封面裁切后就是一张放大的卡片；
   * 给回退封面固定加模糊，把它当环境色块，卡片本身仍留在左下角。
   */
  const usingCoverFallback = !hasWallpaper && !heroImage && !!gameCover

  const backdropStyle = {
    '--wallpaper-image': backdropImage ? `url("${backdropImage}")` : 'none',
    '--wallpaper-dim': String(
      hasWallpaper ? background.dim / 100 : usingCoverFallback ? GAME_COVER_DIM : HERO_DIM,
    ),
    '--wallpaper-blur': hasWallpaper
      ? `${background.blur}px`
      : usingCoverFallback
        ? `${COVER_FALLBACK_BLUR}px`
        : '0px',
  } as React.CSSProperties

  const selectedBusy = selected !== null && launching === selected.name

  const menuItems: MenuItem[] = [
    { id: 'launch', label: t('menu.launch'), icon: 'player-play-filled' },
    { id: 'edit', label: t('menu.edit'), icon: 'pencil' },
    { id: 'delete', label: t('menu.remove'), icon: 'trash', danger: true, separatorBefore: true },
  ]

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
      const key = errorCodeToKey(error.code)
      if (!key) return error.message || t(FALLBACK_ERROR_KEY)
      return t(key, named)
    },
    [t],
  )

  /** 把宿主外观事件或首次拉取结果同步到现有 setter；只做增量，不重写主题系统。 */
  const applyAppearance = useCallback((appearance: AppearanceSettings) => {
    hostAppearanceRef.current = appearance
    syncAppearance(appearance, {
      setTheme,
      setAccent,
      setBackground,
      setHomeCopy,
      setScanOnStart,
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
      void saveAppearance(next).catch((error: unknown) => {
        notify(t('error.actionFailed'), { dismissible: true })
        console.warn('外观设置写入宿主失败', error)
      })
    },
    [desktop, t],
  )

  /**
   * 扫描本机已安装的 P 社游戏并合并入库。
   * 启动时的静默扫描不播报「没有发现」，手动扫描会给结果反馈。
   */
  const scanGames = useCallback(
    async (notifyWhenNone = true) => {
      if (!desktop) return
      if (scanningRef.current) return
      scanningRef.current = true
      setScanning(true)
      try {
        const detected = await detectParadoxGames()
        const known = new Set(apps.map((item) => (item.executablePath || '').toLowerCase()))
        const fresh = detected.filter(
          (item) => !known.has((item.executablePath || '').toLowerCase()),
        )

        if (fresh.length > 0) {
          const next = [...apps, ...fresh]
          setApps(next)
          try {
            await saveApps(next)
          } catch (error) {
            notify(errorMessage(error), { dismissible: true })
          }
          notify(
            fresh.length === 1
              ? t('toast.importedOne').replace('{name}', fresh[0].name)
              : t('toast.importedMany').replace('{count}', String(fresh.length)),
          )
        } else if (notifyWhenNone) {
          notify(t('toast.noNewGames'))
        }
      } catch (error) {
        notify(errorMessage(error), { dismissible: true })
      } finally {
        setScanning(false)
      }
    },
    [apps, desktop, errorMessage, t],
  )

  useEffect(() => {
    const rememberedSelection = readSelectedGame()
    ;(async () => {
      try {
        const loaded = await loadApps()
        setApps(loaded)
        if (rememberedSelection && loaded.some((item) => item.name === rememberedSelection)) {
          setSelectedName(rememberedSelection)
        } else if (rememberedSelection) {
          writeSelectedGame(null)
        }
      } catch (error) {
        // 宿主不可用或配置损坏时保持空列表，错误经提示条告知
        notify(errorMessage(error), { dismissible: true })
      } finally {
        setAppsReady(true)
      }

      if (desktop) {
        try {
          setConfigPath(await getConfigPath())
        } catch {
          // 路径只用于设置页展示，读不到不影响启动
        }
      }

      await initializeAccount()

      void restoreWallpaper()

      // 宿主是外观权威：首次拉取整份设置并增量同步到现有 state 与 DOM。
      // 浏览器预览下降级继续用 localStorage 首帧缓存。
      if (desktop) {
        try {
          const appearance = await loadAppearance()
          if (appearance) applyAppearance(appearance)
        } catch {
          // 拉取失败时沿用 localStorage 首帧缓存，后续由 appearance.changed 校正
        }
      }

      // 首次进入静默扫一次：找到就自动入库，找不到不打扰
      if (desktop && readScanOnStart()) void scanGames(false)
    })()

    // 总线订阅与首次拉取并行：订阅先于 push_initial_state 落位，后续刷新走事件。
    let unlistenApps: (() => void) | null = null
    let unlistenAppearance: (() => void) | null = null
    let unlistenPluginOpen: (() => void) | null = null
    void onAppsChanged((items) => setApps(toLauncherApps(items))).then((fn) => {
      unlistenApps = fn
    })
    void onAppearanceChanged((appearance) => applyAppearance(appearance)).then((fn) => {
      unlistenAppearance = fn
    })
    // 双击 .mslplugin（或第二实例转交 argv）时弹出插件面板：
    // 面板未挂载时它自己不订阅事件，入口只能在这里。具体安装由面板接管队列。
    void onPluginOpenRequested(() => {
      setPluginsOpen(true)
    }).then((fn) => {
      unlistenPluginOpen = fn
    })
    return () => {
      unlistenApps?.()
      unlistenAppearance?.()
      unlistenPluginOpen?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /**
   * 启动时先确认账户模块是否随包分发，再尝试静默续期（记住登录）。
   * 标题栏文案只吃本地缓存，不为这一行字打网络请求。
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
      setAccountEmail(cache.profile?.email ?? cache.rememberedEmail ?? null)
    }

    if (!(await isModuleAvailable(MODULE_ACCOUNTS))) {
      if (!cache?.signedIn) {
        setAccountAvailable(false)
        setAccountLabelSource({ key: 'unavailable' })
      }
      return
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
        setAccountEmail((current) => current ?? state.rememberedEmail)
        // 缓存缺席时也没有昵称，文案从「登录账户」纠正为「已登录」，与真实登录态一致
        setAccountLabelSource((current) => ('text' in current ? current : { key: 'signedIn' }))
      }
    } catch (error) {
      if (isAccountUnavailable(error)) {
        setAccountAvailable(false)
        if (!cache?.signedIn) setAccountLabelSource({ key: 'unavailable' })
        return
      }
      console.warn('恢复登录状态失败', error)
    }
  }

  /** 焦点在页面空白处时，上下键直接换游戏 */
  function stepSelection(step: number) {
    if (!apps.length) return
    const index = apps.findIndex((item) => item.name === selected?.name)
    const next = Math.min(apps.length - 1, Math.max(0, index + step))
    onSelect(apps[next].name)
  }

  /**
   * 全局键：都只在「没有浮层、焦点不在输入框」时生效，
   * 避免和对话框的 Esc、列表的上下键抢同一批按键。
   */
  function onGlobalKey(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      if (menu || dialogVisible || pendingDelete) return
      if (accountOpen) return // 账户抽屉自己处理 Esc
      if (view !== 'library') setView('library')
      return
    }

    if (dialogVisible || pendingDelete || menu) return

    // 游戏库是网格而不是列表：没有选中项可换，Enter 也不该启动上一次选中的游戏
    if (view === 'collection') return

    const focusIdle = document.activeElement === null || document.activeElement === document.body
    if (!focusIdle) return

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      stepSelection(event.key === 'ArrowDown' ? 1 : -1)
      return
    }

    if (event.key === 'Enter' && selected) {
      event.preventDefault()
      void onLaunch(selected)
      return
    }

    if (event.key === 'F2' && selected) {
      event.preventDefault()
      openEdit(selected)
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
  }, [menu, dialogVisible, pendingDelete, accountOpen, view, selected, apps])

  function onSelect(name: string) {
    setSelectedName(name)
    writeSelectedGame(name)
    persistAppearance({ selectedGame: name })
    setView('library')
  }

  /** 从其他页回首页时保留选中；已经在首页时再点一次则清掉选中，回到空白主页 */
  function goHome() {
    if (view === 'library' && selectedName) {
      setSelectedName(null)
      writeSelectedGame(null)
      persistAppearance({ selectedGame: '' })
      return
    }
    setView('library')
  }

  function collapseSidebar() {
    sidebarRef.current?.collapse()
  }

  function launchSelected() {
    const app = selected
    if (app) void onLaunch(app)
  }

  /** 首页选中游戏后右键打开同一套菜单：编辑与移除不必再占一个常驻按钮 */
  function onHomeContextMenu(event: React.MouseEvent) {
    const app = selected
    if (!app) return
    event.preventDefault()
    setMenu({ x: event.clientX, y: event.clientY, app })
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
    setAccountEmail(cache?.profile?.email ?? state.rememberedEmail ?? null)
  }

  function openEdit(app: LauncherApp) {
    setEditing(app)
    setDialogVisible(true)
  }

  async function onSave(app: LauncherApp) {
    const target = editing
    const next = [...apps]
    const index = target ? next.findIndex((item) => item.name === target.name) : -1
    if (index >= 0) {
      next[index] = app
    } else {
      next.push(app)
    }

    try {
      await saveApps(next)
      setApps(next)
      setSelectedName(app.name)
      writeSelectedGame(app.name)
      persistAppearance({ selectedGame: app.name })
      setView('library')
      setDialogVisible(false)
      notify(t('toast.saved'))
    } catch (error) {
      notify(errorMessage(error, { name: app.name }), { dismissible: true })
    }
  }

  async function confirmDelete() {
    const target = pendingDelete
    setPendingDelete(null)
    if (!target) return

    const next = apps.filter((item) => item.name !== target.name)
    setApps(next)
    if (selectedName === target.name) {
      setSelectedName(null)
      writeSelectedGame(null)
      persistAppearance({ selectedGame: '' })
    }

    try {
      await saveApps(next)
      setDialogVisible(false)
      notify(t('toast.removed'))
    } catch (error) {
      notify(errorMessage(error, { name: target.name }), { dismissible: true })
    }
  }

  async function onLaunch(app: LauncherApp) {
    if (launching) return

    setLaunching(app.name)
    const startedAt = Date.now()
    try {
      await launchApp(app.name)
      recordLaunch(app.name)

      const elapsed = Date.now() - startedAt
      if (elapsed < MIN_LAUNCH_FEEDBACK) {
        await new Promise((resolve) => setTimeout(resolve, MIN_LAUNCH_FEEDBACK - elapsed))
      }
    } catch (error) {
      notify(errorMessage(error, { name: app.name }), { dismissible: true })
    } finally {
      setLaunching(null)
    }
  }

  function onMenuSelect(id: string) {
    const target = menu?.app
    setMenu(null)
    if (!target) return

    if (id === 'launch') void onLaunch(target)
    else if (id === 'edit') openEdit(target)
    else if (id === 'delete') setPendingDelete(target)
  }

  function setTheme(value: Theme) {
    setThemeState(value)
    document.documentElement.dataset.theme = value
    try {
      localStorage.setItem(THEME_KEY, value)
    } catch {
      // 存不下只影响下次启动的默认值，不影响当前切换
    }
    persistAppearance({ theme: value })
  }

  function setAccent(value: string) {
    const normalized = writeAccent(value)
    setAccentState(normalized)
    persistAppearance({ accent: normalized })
  }

  function setBackground(value: BackgroundSettings) {
    const normalized = writeBackground(value)
    setBackgroundState(normalized)
    persistAppearance({
      backgroundKind: normalized.kind,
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

  function setScanOnStart(value: boolean) {
    setScanOnStartState(value)
    try {
      localStorage.setItem(SCAN_ON_START_KEY, value ? '1' : '0')
    } catch {
      // 记不住只影响下次启动
    }
    persistAppearance({ scanOnStart: value })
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

  async function restoreWallpaper() {
    try {
      const blob = await loadWallpaper()
      if (blob) setWallpaperObjectUrl(blob)
    } catch (error) {
      console.warn('读取自定义背景失败', error)
    }
  }

  async function onBackgroundFile(file: File) {
    if (file.type && !file.type.startsWith('image/')) {
      notify(t('settings.background.invalid'))
      return
    }
    if (file.size > MAX_WALLPAPER_BYTES) {
      notify(t('settings.background.tooLarge'))
      return
    }
    try {
      await saveWallpaper(file)
      setWallpaperObjectUrl(file)
      setBackground({ ...background, kind: 'image' })
    } catch (error) {
      console.warn('保存自定义背景失败', error)
      notify(t('settings.background.saveFailed'))
    }
  }

  async function removeBackground() {
    try {
      await clearWallpaper()
    } catch (error) {
      console.warn('清除自定义背景失败', error)
    }
    setWallpaperObjectUrl(null)
    setBackground({ ...background, kind: 'grid' })
  }

  function recordLaunch(name: string) {
    const at = Date.now()
    const next: LaunchEvent[] = [{ name, at }, ...launches].slice(0, MAX_EVENTS)
    setLaunches(next)
    persistAppearance({ launches: next })
    try {
      localStorage.setItem(LAUNCH_KEY, JSON.stringify(next))
    } catch {
      // 只影响记录，不影响启动本身
    }
  }

  return (
    <div className={`window${windowFocused ? '' : ' is-inactive'}`}>
      <div
        ref={backdropRef}
        className={`backdrop${hasBackdrop ? ' has-backdrop' : ''}`}
        style={backdropStyle}
      >
        {heroImage && !hasWallpaper && <div className="backdrop-wallpaper-ambient" />}
        {hasBackdrop && (
          <div className={`backdrop-wallpaper${!!heroImage && !hasWallpaper ? ' is-hero' : ''}`} />
        )}
        {hasBackdrop && <div className="backdrop-shade" />}
        {heroImage && !hasWallpaper && <div className="backdrop-edge" />}
      </div>

      <TitleBar
        accountLabel={accountLabel}
        accountTip={accountTip}
        accountAvailable={accountAvailable}
        accountSignedIn={accountSignedIn}
        accountEmail={accountEmail}
        accountInitial={accountInitial}
        accountActive={accountOpen}
        theme={theme}
        onAccount={() => setAccountOpen((open) => !open)}
        onToggleTheme={() => setTheme(theme === 'light' ? 'dark' : 'light')}
      />

      <div className="body">
        <Sidebar
          ref={sidebarRef}
          homeActive={view === 'library'}
          collectionActive={view === 'collection'}
          settingsActive={view === 'settings'}
          onHome={goHome}
          onCollection={() => setView('collection')}
          onSettings={() => setView('settings')}
          onOpenLog={() => setLogOpen(true)}
          onOpenPlugins={() => setPluginsOpen(true)}
        />

        <main className="main" ref={mainRef} onClick={collapseSidebar}>
          <div ref={stageRef} className={`view-stage${viewLeaving ? ' is-leaving' : ''}`}>
            {displayedView === 'settings' && (
              <SettingsView
                theme={theme}
                material={material}
                accent={accent}
                background={background}
                wallpaperUrl={wallpaperUrl}
                homeTitle={homeCopy.title}
                homeTagline={homeCopy.tagline}
                configPath={configPath}
                desktop={desktop}
                scanning={scanning}
                gameCount={apps.length}
                scanOnStart={scanOnStart}
                logLevel={logLevel}
                loading={!appsReady}
                onUpdateTheme={setTheme}
                onUpdateMaterial={() => undefined}
                onUpdateAccent={setAccent}
                onUpdateBackground={setBackground}
                onUpdateHomeTitle={(value) => setHomeCopy({ title: value })}
                onUpdateHomeTagline={(value) => setHomeCopy({ tagline: value })}
                onResetHomeCopy={resetHomeCopy}
                onUpdateScanOnStart={setScanOnStart}
                onUpdateLogLevel={setLogLevel}
                onOpenFolder={() => void openConfigFolder()}
                onScan={() => void scanGames()}
                onBackgroundFile={(file) => void onBackgroundFile(file)}
                onRemoveBackground={() => void removeBackground()}
              />
            )}

            {displayedView === 'collection' && (
              <LibraryView
                apps={apps}
                scanning={scanning}
                desktop={desktop}
                loading={!appsReady}
                onSelect={onSelect}
                onScan={() => void scanGames()}
              />
            )}

            {displayedView === 'library' && (
              <div
                className={`home${hasBackdrop ? ' on-backdrop' : ''}`}
                onContextMenu={onHomeContextMenu}
              >
                <HomeMark title={homeTitle} tagline={homeTagline} />
                {!appsReady ? (
                  <div className="home-loading" aria-busy="true">
                    <SkeletonGroup shapes={['circle', 'line', 'line']} />
                  </div>
                ) : (
                  apps.length > 0 && (
                    <GameFolder
                      apps={apps}
                      selectedName={selected?.name ?? null}
                      onSelect={onSelect}
                      onMore={() => setView('collection')}
                    />
                  )
                )}
                {selected && (
                  <div className="home-launch">
                    <Btn
                      variant="primary"
                      size="lg"
                      className="home-launch-btn"
                      disabled={launching !== null}
                      aria-busy={selectedBusy}
                      title={t('home.launchNamed').replace('{name}', selected.name)}
                      aria-label={t('home.launchNamed').replace('{name}', selected.name)}
                      onClick={launchSelected}
                    >
                      <Icon
                        name={selectedBusy ? 'refresh' : 'player-play-filled'}
                        size={selectedBusy ? 15 : 14}
                        className={selectedBusy ? 'icon-spin' : undefined}
                      />
                      <span className="home-launch-text">
                        {selectedBusy ? t('home.launching') : t('home.launch')}
                      </span>
                      {launching === null && (
                        <span className="home-launch-key" aria-hidden="true">
                          Enter
                        </span>
                      )}
                    </Btn>
                  </div>
                )}
              </div>
            )}
          </div>
        </main>

        {/* 侧栏展开时压在主区上的遮罩层：点它收起侧栏。
            显隐与能否接收点击由 main.css 的 :has() 规则决定，这里不判断展开状态 */}
        <div className="sb-scrim" onClick={collapseSidebar} />
      </div>

      {/* 底部暗角按窗口定位：放在 .home 里会被 .main 的 padding 收进内容盒，
          右缘与底缘停在离窗边 26px 处，与铺满整窗的背景图之间露出一条硬边 */}
      {hasBackdrop && view === 'library' && <div className="home-scrim" aria-hidden="true" />}

      {view === 'library' && selected && gameVersionLabel && (
        <div ref={versionRef} className={`home-version${hasBackdrop ? ' on-backdrop' : ''}`}>
          {gameVersionLabel}
        </div>
      )}

      <AccountView
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        onChanged={onAccountChanged}
      />

      {logOpen && <LogView onClose={() => setLogOpen(false)} />}

      {pluginsOpen && <PluginsView onClose={() => setPluginsOpen(false)} />}

      <AppEditDialog
        visible={dialogVisible}
        app={editing}
        takenNames={takenNames}
        onClose={() => setDialogVisible(false)}
        onSave={(app) => void onSave(app)}
        onDelete={(name) => setPendingDelete(apps.find((item) => item.name === name) ?? null)}
      />

      <ModalDialog
        open={pendingDelete !== null}
        title={t('dialog.remove.title')}
        width={380}
        onClose={() => setPendingDelete(null)}
        footer={
          <>
            <span className="spacer" />
            <Btn onClick={() => setPendingDelete(null)}>{t('common.cancel')}</Btn>
            <Btn variant="danger" onClick={() => void confirmDelete()}>
              {t('dialog.remove.confirm')}
            </Btn>
          </>
        }
      >
        <p style={{ fontSize: 'var(--fs-sm)', color: 'var(--ink-2)', lineHeight: 1.7 }}>
          {t('dialog.remove.body').replace('{name}', pendingDelete?.name ?? '')}
        </p>
      </ModalDialog>

      {menu && (
        <Menu
          x={menu.x}
          y={menu.y}
          items={menuItems}
          onSelect={onMenuSelect}
          onClose={() => setMenu(null)}
        />
      )}

      <ToastHost />
    </div>
  )
}

/** 首页品牌区：随挂载播一次 GSAP 入场（原 .rise 关键帧） */
function HomeMark({ title, tagline }: { title: string; tagline: string }) {
  const riseRef = useEnter<HTMLDivElement>('rise')
  return (
    <div ref={riseRef} className="home-mark">
      <span className="home-star" aria-hidden="true" />
      <h1>{title}</h1>
      <p className="home-tagline">{tagline}</p>
    </div>
  )
}

export default function App() {
  return (
    <LocaleProvider>
      <LauncherApp />
    </LocaleProvider>
  )
}
