<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NConfigProvider, enUS as naiveEnUS, zhCN as naiveZhCN, dateEnUS, dateZhCN } from 'naive-ui'
import { useI18n } from 'vue-i18n'
import { createThemeOverrides } from './theme'
import { coverFor } from './game-covers'
import { requestArtwork } from './artwork'
import { requestGameVersion } from './game-version'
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
import { clearHomeCopy, readHomeCopy, writeHomeCopy, type HomeCopy } from './home-copy'
import { readSelectedGame, writeSelectedGame } from './selected-game'
import TitleBar from './components/TitleBar.vue'
import Sidebar from './components/Sidebar.vue'
import GameFolder from './components/GameFolder.vue'
import LibraryView from './components/LibraryView.vue'
import SettingsView from './components/SettingsView.vue'
import AccountView from './components/AccountView.vue'
import AppEditDialog from './components/AppEditDialog.vue'
import Btn from './components/ui/Btn.vue'
import Icon from './components/ui/Icon.vue'
import Menu from './components/ui/Menu.vue'
import ModalDialog from './components/ui/ModalDialog.vue'
import ToastHost from './components/ui/ToastHost.vue'
import { notify } from './components/ui/toast'
import type { MenuItem } from './components/ui/menu'
import {
  loadApps,
  saveApps,
  launchApp,
  detectParadoxGames,
  openConfigFolder,
  getConfigPath,
  isDesktop,
  IpcError,
} from './api/bridge'
import {
  restoreAccount,
  getAccountState,
  isAccountUnavailable,
  type AccountState,
} from './api/account'
import { readAccountCache } from './api/accountCache'
import { isModuleAvailable, MODULE_ACCOUNTS } from './api/modules'
import type { LauncherApp } from './types'

type LaunchEvent = { name: string; at: number }
// library 是首页（选中游戏后同一页切背景与启动按钮）；collection 是独立的游戏库网格，两者互斥
type View = 'library' | 'collection' | 'settings'

const { t, locale } = useI18n()

/** naive-ui 自己的文案（日期、空状态、分页…）跟随界面语言，别让它们停在英文 */
const naiveLocale = computed(() => (locale.value === 'zh-CN' ? naiveZhCN : naiveEnUS))
const naiveDateLocale = computed(() => (locale.value === 'zh-CN' ? dateZhCN : dateEnUS))

const apps = ref<LauncherApp[]>([])
const desktop = isDesktop()
const view = ref<View>('library')
const selectedName = ref<string | null>(null)
/** 宿主窗口是否在前台：失焦时把标题栏、侧栏和主视觉压暗一档 */
const windowFocused = ref(true)

const dialogVisible = ref(false)
const editing = ref<LauncherApp | null>(null)
const pendingDelete = ref<LauncherApp | null>(null)
const menu = ref<{ x: number; y: number; app: LauncherApp } | null>(null)

/** 账户弹窗的开关（账户内容在 AccountView 内部，这里只管开合） */
const accountOpen = ref(false)
/** 正在扫描本机已装的 P 社游戏 */
const scanning = ref(false)

const account = ref<AccountState | null>(null)
/**
 * 标题栏文案：未登录与模块不可用时直接显示在按钮里；登录后按钮只留头像，
 * 昵称退到 tooltip 与无障碍名称，邮箱在任何一处都不出现。
 * 固定状态存 key（切换语言时跟着变），登录后的名字存原文——存成字符串会让
 * 切成英文后的标题栏一直停在中文。
 */
const accountLabelSource = ref<{ key: 'signIn' | 'signedIn' | 'unavailable' } | { text: string }>({
  key: 'signIn',
})
const accountLabel = computed(() =>
  'text' in accountLabelSource.value
    ? accountLabelSource.value.text
    : t(`titlebar.${accountLabelSource.value.key}`),
)
/**
 * 悬停提示。登录后按钮只剩头像，这里是唯一能读出「当前是哪个账户」的文字出口：
 * 有昵称就给昵称，没有昵称退回中性的「账户」，邮箱与「已登录」都不出现在这里。
 */
const accountTip = computed(() =>
  'text' in accountLabelSource.value ? accountLabelSource.value.text : t('titlebar.account'),
)
/** 头像取自邮箱哈希；与文案分开存，昵称为空时头像仍然成立 */
const accountEmail = ref<string | null>(null)
const accountSignedIn = computed(() => account.value?.signedIn === true)
const accountAvailable = ref(true)

const configPath = ref('')

/** 侧栏实例：只用来在主区被点击时调 collapse() */
const sidebarRef = ref<InstanceType<typeof Sidebar> | null>(null)

/** 正在启动的游戏名：侧栏行与首页启动按钮据此进入忙碌态，并忽略重复点击 */
const launching = ref<string | null>(null)

/* ── 启动记录：宿主没有运行状态通道，前端自己记一份启动时刻 ── */
const LAUNCH_KEY = 'meetstar.launches'
const LEGACY_KEY = 'meetstar.last'
const MAX_EVENTS = 40

const launches = ref<LaunchEvent[]>(readLaunches())

const THEME_KEY = 'meetstar.theme'
const MATERIAL_KEY = 'meetstar.material'
const SCAN_ON_START_KEY = 'meetstar.scanOnStart'
type Theme = 'light' | 'dark'
type Material = 'acrylic' | 'frosted' | 'solid'

const theme = ref<Theme>(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')
const material = ref<Material>(readMaterial())
const accent = ref(readAccent())
const background = ref<BackgroundSettings>(readBackground())
const homeCopy = ref<HomeCopy>(readHomeCopy())
const scanOnStart = ref(readScanOnStart())
/** 背景图的 object URL：图片本身在 IndexedDB，这里只留当前会话可用的地址 */
const wallpaperUrl = ref<string | null>(null)
let wallpaperObjectUrl: string | null = null
/** 选中游戏的 Steam 库横版背景图（data URL）；加载失败保持 null，回退封面 */
const heroArtwork = ref<string | null>(null)
let artworkRequest = 0
/** 选中游戏安装目录声明的版本号；没有元数据时保持 null，首页不显示版本行 */
const gameVersion = ref<string | null>(null)
let versionRequest = 0

/** naive-ui 的颜色要在 JS 里解析，所以按明暗各给一份具体色值 */
const nOverrides = computed(() => createThemeOverrides(theme.value, accent.value))

// 主题色一变就同步内联 CSS 变量；首帧缓存由 index.html 的内联脚本读取
watch([theme, accent], () => applyAccent(theme.value, accent.value), { immediate: true })

const takenNames = computed(() => apps.value.map((item) => item.name))
/**
 * 头像图片取不到时显示的首字，只认昵称。昵称为空就交给用户图标：
 * 「已登录」这类固定文案取首字会显示成「已」，从邮箱取又会把地址带进标题栏。
 */
const accountInitial = computed(() =>
  accountSignedIn.value && 'text' in accountLabelSource.value
    ? accountLabelSource.value.text.trim().charAt(0).toUpperCase()
    : '',
)

/** 选中只做精确匹配：没有选中时主区停留在主页字标，不自动挑第一个 */
const selected = computed(() => apps.value.find((item) => item.name === selectedName.value) ?? null)

/** 首页文字留空时回落到语言包，默认文案仍随界面语言切换 */
const homeTitle = computed(() => homeCopy.value.title || t('home.title'))
const homeTagline = computed(() => homeCopy.value.tagline || t('home.tagline'))

/**
 * 切换游戏或界面语言时换背景图；动画期间不用旧图，先清空再等请求。
 * 请求带序号，快速连点时只接受最后一次的结果。
 */
watch(
  [() => selected.value?.executablePath ?? null, locale],
  async ([executablePath]) => {
    const request = ++artworkRequest
    heroArtwork.value = null
    if (!desktop || !executablePath) return

    const dataUrl = await requestArtwork(executablePath, locale.value)
    if (request === artworkRequest) heroArtwork.value = dataUrl
  },
  { immediate: true },
)

const hasWallpaper = computed(() => background.value.kind === 'image' && !!wallpaperUrl.value)

/** 版本串统一带 v 前缀：EU4 的 rawVersion 自带 v，HoI4 的不带 */
const gameVersionLabel = computed(() => {
  const version = gameVersion.value
  if (!version) return null
  return /^v/i.test(version) ? version : `v${version}`
})

/**
 * 版本与背景图分开取：版本来自安装目录的静态文件，不依赖 Steam；
 * 序号保证快速切换时只接受最后一次结果。
 */
watch(
  () => selected.value?.executablePath ?? null,
  async (executablePath) => {
    const request = ++versionRequest
    gameVersion.value = null
    if (!desktop || !executablePath) return

    const version = await requestGameVersion(executablePath)
    if (request === versionRequest) gameVersion.value = version
  },
  { immediate: true },
)

/** 游戏封面只在首页生效：切到游戏库或设置时仍用自定义背景 */
const gameCover = computed(() =>
  view.value === 'library' && selected.value ? coverFor(selected.value.name) : null,
)

/** 横版库背景图只在首页生效；切到设置或游戏库时不抢自定义背景 */
const heroImage = computed(() =>
  view.value === 'library' && heroArtwork.value ? heroArtwork.value : null,
)

/** 自定义背景优先，其次 Steam 横版图，最后竖版封面 */
const backdropImage = computed(() => {
  if (hasWallpaper.value) return wallpaperUrl.value
  return heroImage.value ?? gameCover.value
})

const hasBackdrop = computed(() => !!backdropImage.value)

/**
 * 没有横版图时封面仍会铺满整屏，但竖版封面裁切后就是一张放大的卡牌；
 * 给回退封面固定加模糊，把它当环境色块，卡牌本身仍留在左下角。
 */
const GAME_COVER_DIM = 0.55
const HERO_DIM = 0.18
const COVER_FALLBACK_BLUR = 18

const usingCoverFallback = computed(
  () => !hasWallpaper.value && !heroImage.value && !!gameCover.value,
)

const backdropStyle = computed(() => ({
  '--wallpaper-image': backdropImage.value ? `url("${backdropImage.value}")` : 'none',
  '--wallpaper-dim': String(
    hasWallpaper.value
      ? background.value.dim / 100
      : usingCoverFallback.value
        ? GAME_COVER_DIM
        : HERO_DIM,
  ),
  '--wallpaper-blur': hasWallpaper.value
    ? `${background.value.blur}px`
    : usingCoverFallback.value
      ? `${COVER_FALLBACK_BLUR}px`
      : '0px',
}))

const selectedBusy = computed(
  () => selected.value !== null && launching.value === selected.value.name,
)

const menuItems = computed<MenuItem[]>(() => [
  { id: 'launch', label: t('menu.launch'), icon: 'player-play-filled' },
  { id: 'edit', label: t('menu.edit'), icon: 'pencil' },
  { id: 'delete', label: t('menu.remove'), icon: 'trash', danger: true, separatorBefore: true },
])

onMounted(async () => {
  window.addEventListener('keydown', onGlobalKey)
  window.addEventListener('focus', onWindowFocus)
  window.addEventListener('blur', onWindowBlur)
  window.addEventListener('pointermove', onWindowFocus, { passive: true })
  window.addEventListener('pointerdown', onWindowFocus, { passive: true })

  const rememberedSelection = readSelectedGame()
  try {
    apps.value = await loadApps()
    if (rememberedSelection && apps.value.some((item) => item.name === rememberedSelection)) {
      selectedName.value = rememberedSelection
    } else if (rememberedSelection) {
      writeSelectedGame(null)
    }
  } catch (error) {
    // 宿主不可用或配置损坏时保持空列表，错误经提示条告知
    notify(errorMessage(error), { dismissible: true })
  }

  if (desktop) {
    try {
      configPath.value = await getConfigPath()
    } catch {
      // 路径只用于设置页展示，读不到不影响启动
    }
  }

  await initializeAccount()
  void restoreWallpaper()

  // 首次进入静默扫描一次：扫到就自动入库，扫不到不打扰
  if (desktop && scanOnStart.value) void scanGames(false)
})

/**
 * 扫描本机已安装的 P 社游戏并合并入库。
 * 启动时的静默扫描不播报「没有发现」，手动扫描会给出结果反馈。
 */
async function scanGames(notifyWhenNone = true) {
  if (scanning.value || !desktop) return
  scanning.value = true
  try {
    const detected = await detectParadoxGames()
    const known = new Set(apps.value.map((item) => (item.executablePath || '').toLowerCase()))
    const fresh = detected.filter((item) => !known.has((item.executablePath || '').toLowerCase()))

    if (fresh.length) {
      apps.value = [...apps.value, ...fresh]
      try {
        await saveApps(apps.value)
      } catch (error) {
        notify(errorMessage(error), { dismissible: true })
      }
      notify(
        fresh.length === 1
          ? t('toast.importedOne', { name: fresh[0].name })
          : t('toast.importedMany', { count: fresh.length }, fresh.length),
      )
    } else if (notifyWhenNone) {
      notify(t('toast.noNewGames'))
    }
  } catch (error) {
    notify(errorMessage(error), { dismissible: true })
  } finally {
    scanning.value = false
  }
}

onBeforeUnmount(() => {
  artworkRequest++
  versionRequest++
  window.removeEventListener('keydown', onGlobalKey)
  window.removeEventListener('focus', onWindowFocus)
  window.removeEventListener('blur', onWindowBlur)
  window.removeEventListener('pointermove', onWindowFocus)
  window.removeEventListener('pointerdown', onWindowFocus)
  if (wallpaperObjectUrl) URL.revokeObjectURL(wallpaperObjectUrl)
})

function onWindowFocus() {
  windowFocused.value = true
}

function onWindowBlur() {
  windowFocused.value = false
}

/**
 * 全局键：都只在「没有浮层、焦点不在输入框」时生效，
 * 避免和对话框的 Esc、列表的上下键抢同一批按键。
 */
function onGlobalKey(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (menu.value || dialogVisible.value || pendingDelete.value) return
    if (accountOpen.value) return // 账户抽屉自己处理 Esc
    if (view.value !== 'library') view.value = 'library'
    return
  }

  if (dialogVisible.value || pendingDelete.value || menu.value) return

  // 游戏库是网格而不是列表：没有选中项可换，Enter 也不该启动上一次选中的游戏
  if (view.value === 'collection') return

  const focusIdle = document.activeElement === null || document.activeElement === document.body
  if (!focusIdle) return

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    stepSelection(event.key === 'ArrowDown' ? 1 : -1)
    return
  }

  if (event.key === 'Enter' && selected.value) {
    event.preventDefault()
    void onLaunch(selected.value)
    return
  }

  if (event.key === 'F2' && selected.value) {
    event.preventDefault()
    openEdit(selected.value)
  }
}

/** 焦点在页面空白处时，上下键直接换游戏 */
function stepSelection(step: number) {
  if (!apps.value.length) return
  const index = apps.value.findIndex((item) => item.name === selected.value?.name)
  const next = Math.min(apps.value.length - 1, Math.max(0, index + step))
  onSelect(apps.value[next].name)
}

function onSelect(name: string) {
  selectedName.value = name
  writeSelectedGame(name)
  view.value = 'library'
}

/** 从其他页回首页时保留选中；已经在首页时再点一次则清掉选中，回到空白主页 */
function goHome() {
  if (view.value === 'library' && selectedName.value) {
    selectedName.value = null
    writeSelectedGame(null)
    return
  }
  view.value = 'library'
}

/** 点主区任意位置收回展开的侧栏；侧栏内部与浮层（抽屉、弹窗）不经过这里 */
function collapseSidebar() {
  sidebarRef.value?.collapse()
}

function launchSelected() {
  const app = selected.value
  if (app) void onLaunch(app)
}

/** 首页选中游戏后右键打开同一套菜单：编辑与移除不必再占一个常驻按钮 */
function onHomeContextMenu(event: MouseEvent) {
  const app = selected.value
  if (!app) return
  event.preventDefault()
  openMenu(app, event.clientX, event.clientY)
}

/**
 * 启动时先确认账户模块是否随包分发，再尝试静默续期（记住登录）。
 * 标题栏文案只吃本地缓存，不为这一行字打网络请求。
 * 账户模块缺席或网络失败都不应影响主界面加载。
 */
async function initializeAccount() {
  const cache = readAccountCache()
  if (cache?.signedIn) {
    account.value = {
      signedIn: true,
      userId: cache.profile?.userId ?? null,
      trustLevel: null,
      expiresAt: null,
      provider: null,
      remembered: true,
      rememberedEmail: cache.rememberedEmail,
    }
    const name = cache.profile?.displayName
    accountLabelSource.value = name ? { text: name } : { key: 'signedIn' }
    accountEmail.value = cache.profile?.email ?? cache.rememberedEmail ?? null
  }

  if (!(await isModuleAvailable(MODULE_ACCOUNTS))) {
    if (!cache?.signedIn) {
      accountAvailable.value = false
      accountLabelSource.value = { key: 'unavailable' }
    }
    return
  }

  try {
    account.value = (await restoreAccount()) ?? (await getAccountState())
    // 宿主说没登录就以宿主为准，别让缓存摆出一个假头像
    if (!account.value?.signedIn) {
      accountLabelSource.value = { key: 'signIn' }
      accountEmail.value = null
    } else if (!accountEmail.value) {
      // 首启没有缓存：用宿主记住的登录邮箱拼头像，不为一个头像再发一次 profile 请求
      accountEmail.value = account.value.rememberedEmail
      // 缓存缺席时也没有昵称，文案从「登录账户」纠正为「已登录」，与真实登录态一致
      if (!('text' in accountLabelSource.value)) accountLabelSource.value = { key: 'signedIn' }
    }
  } catch (error) {
    if (isAccountUnavailable(error)) {
      accountAvailable.value = false
      if (!cache?.signedIn) accountLabelSource.value = { key: 'unavailable' }
      return
    }
    console.warn('恢复登录状态失败', error)
  }
}

/** 账户页做过的任何变更都会广播回来，标题栏文案直接吃缓存，不再单独请求 */
function onAccountChanged(state: AccountState | null) {
  account.value = state
  if (!state?.signedIn) {
    accountLabelSource.value = { key: 'signIn' }
    accountEmail.value = null
    return
  }
  const cache = readAccountCache()
  const name = cache?.profile?.displayName
  accountLabelSource.value = name ? { text: name } : { key: 'signedIn' }
  accountEmail.value = cache?.profile?.email ?? state.rememberedEmail ?? null
}

function openEdit(app: LauncherApp) {
  editing.value = app
  dialogVisible.value = true
}

async function onSave(app: LauncherApp) {
  const target = editing.value
  const index = target ? apps.value.findIndex((item) => item.name === target.name) : -1
  if (index >= 0) {
    apps.value[index] = app
  } else {
    apps.value.push(app)
  }

  try {
    await saveApps(apps.value)
    selectedName.value = app.name
    writeSelectedGame(app.name)
    view.value = 'library'
    dialogVisible.value = false
    notify(t('toast.saved'))
  } catch (error) {
    notify(errorMessage(error), { dismissible: true })
  }
}

function requestDelete(name: string) {
  pendingDelete.value = apps.value.find((item) => item.name === name) ?? null
}

async function confirmDelete() {
  const target = pendingDelete.value
  pendingDelete.value = null
  if (!target) return

  apps.value = apps.value.filter((item) => item.name !== target.name)
  if (selectedName.value === target.name) {
    selectedName.value = null
    writeSelectedGame(null)
  }

  try {
    await saveApps(apps.value)
    dialogVisible.value = false
    notify(t('toast.removed'))
  } catch (error) {
    notify(errorMessage(error), { dismissible: true })
  }
}

/** 启动再快也让忙碌态留够时间，否则用户看不到任何反馈 */
const MIN_LAUNCH_FEEDBACK = 420

async function onLaunch(app: LauncherApp) {
  if (launching.value) return

  launching.value = app.name
  const startedAt = Date.now()
  try {
    await launchApp(app.name)
    recordLaunch(app.name)

    const elapsed = Date.now() - startedAt
    if (elapsed < MIN_LAUNCH_FEEDBACK) {
      await new Promise((resolve) => setTimeout(resolve, MIN_LAUNCH_FEEDBACK - elapsed))
    }
  } catch (error) {
    notify(errorMessage(error), { dismissible: true })
  } finally {
    launching.value = null
  }
}

function openMenu(app: LauncherApp, x: number, y: number) {
  menu.value = { x, y, app }
}

function onMenuSelect(id: string) {
  const target = menu.value?.app
  menu.value = null
  if (!target) return

  if (id === 'launch') void onLaunch(target)
  else if (id === 'edit') openEdit(target)
  else if (id === 'delete') requestDelete(target.name)
}

function setTheme(value: Theme) {
  theme.value = value
  document.documentElement.dataset.theme = value
  try {
    localStorage.setItem(THEME_KEY, value)
  } catch {
    // 存不下只影响下次启动的默认值，不影响当前切换
  }
}

function setMaterial(value: Material) {
  material.value = value
  document.documentElement.dataset.material = value
  try {
    localStorage.setItem(MATERIAL_KEY, value)
  } catch {
    // 同上
  }
}

function readMaterial(): Material {
  const value = document.documentElement.dataset.material
  return value === 'frosted' || value === 'solid' ? value : 'acrylic'
}

function setAccent(value: string) {
  accent.value = writeAccent(value)
}

function setBackground(next: BackgroundSettings) {
  background.value = writeBackground(next)
}

function setHomeCopy(patch: Partial<HomeCopy>) {
  homeCopy.value = writeHomeCopy({ ...homeCopy.value, ...patch })
}

function resetHomeCopy() {
  clearHomeCopy()
  homeCopy.value = { title: '', tagline: '' }
}

function setScanOnStart(value: boolean) {
  scanOnStart.value = value
  try {
    localStorage.setItem(SCAN_ON_START_KEY, value ? '1' : '0')
  } catch {
    // 记不住只影响下次启动
  }
}

function readScanOnStart(): boolean {
  try {
    return localStorage.getItem(SCAN_ON_START_KEY) !== '0'
  } catch {
    return true
  }
}

function setWallpaperUrl(blob: Blob | null) {
  if (wallpaperObjectUrl) {
    URL.revokeObjectURL(wallpaperObjectUrl)
    wallpaperObjectUrl = null
  }
  wallpaperUrl.value = blob ? URL.createObjectURL(blob) : null
  wallpaperObjectUrl = wallpaperUrl.value
}

async function restoreWallpaper() {
  try {
    const blob = await loadWallpaper()
    if (blob) setWallpaperUrl(blob)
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
    setWallpaperUrl(file)
    background.value = writeBackground({ ...background.value, kind: 'image' })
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
  setWallpaperUrl(null)
  background.value = writeBackground({ ...background.value, kind: 'grid' })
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

function isLaunchEvent(value: unknown): value is LaunchEvent {
  if (typeof value !== 'object' || value === null) return false
  const event = value as { name?: unknown; at?: unknown }
  return typeof event.name === 'string' && typeof event.at === 'number' && event.at > 0
}

function recordLaunch(name: string) {
  const next: LaunchEvent[] = [{ name, at: Date.now() }, ...launches.value].slice(0, MAX_EVENTS)
  launches.value = next
  try {
    localStorage.setItem(LAUNCH_KEY, JSON.stringify(next))
  } catch {
    // 只影响记录，不影响启动本身
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof IpcError) {
    return error.code === 'EXECUTABLE_NOT_FOUND' ? t('error.executableNotFound') : error.message
  }
  return t('error.actionFailed')
}
</script>

<template>
  <NConfigProvider
    abstract
    :theme-overrides="nOverrides"
    :locale="naiveLocale"
    :date-locale="naiveDateLocale"
  >
    <div
      class="window"
      :class="{
        'is-inactive': !windowFocused,
      }"
    >
      <div class="backdrop" :class="{ 'has-backdrop': hasBackdrop }" :style="backdropStyle">
        <div v-if="heroImage && !hasWallpaper" class="backdrop-wallpaper-ambient" />
        <div
          v-if="hasBackdrop"
          class="backdrop-wallpaper"
          :class="{ 'is-hero': !!heroImage && !hasWallpaper }"
        />
        <div v-if="hasBackdrop" class="backdrop-shade" />
        <div v-if="heroImage && !hasWallpaper" class="backdrop-edge" />
      </div>

      <TitleBar
        :account-label="accountLabel"
        :account-tip="accountTip"
        :account-available="accountAvailable"
        :account-signed-in="accountSignedIn"
        :account-email="accountEmail"
        :account-initial="accountInitial"
        :account-active="accountOpen"
        :theme="theme"
        @account="accountOpen = !accountOpen"
        @toggle-theme="setTheme(theme === 'light' ? 'dark' : 'light')"
      />

      <div class="body">
        <Sidebar
          ref="sidebarRef"
          :home-active="view === 'library'"
          :collection-active="view === 'collection'"
          :settings-active="view === 'settings'"
          @home="goHome"
          @collection="view = 'collection'"
          @settings="view = 'settings'"
        />

        <main class="main" @click="collapseSidebar">
          <SettingsView
            v-if="view === 'settings'"
            :theme="theme"
            :material="material"
            :accent="accent"
            :background="background"
            :wallpaper-url="wallpaperUrl"
            :home-title="homeCopy.title"
            :home-tagline="homeCopy.tagline"
            :config-path="configPath"
            :desktop="desktop"
            :scanning="scanning"
            :game-count="apps.length"
            :scan-on-start="scanOnStart"
            @update:theme="setTheme"
            @update:material="setMaterial"
            @update:accent="setAccent"
            @update:background="setBackground"
            @update:home-title="setHomeCopy({ title: $event })"
            @update:home-tagline="setHomeCopy({ tagline: $event })"
            @reset-home-copy="resetHomeCopy"
            @update:scan-on-start="setScanOnStart"
            @open-folder="openConfigFolder()"
            @scan="scanGames()"
            @background-file="onBackgroundFile"
            @remove-background="removeBackground"
          />

          <LibraryView
            v-else-if="view === 'collection'"
            :apps="apps"
            :scanning="scanning"
            :desktop="desktop"
            @select="onSelect"
            @scan="scanGames()"
          />

          <div
            v-else
            class="home"
            :class="{ 'on-backdrop': hasBackdrop }"
            @contextmenu="onHomeContextMenu"
          >
            <div class="home-mark rise">
              <span class="home-star" aria-hidden="true" />
              <h1>{{ homeTitle }}</h1>
              <p class="home-tagline">{{ homeTagline }}</p>
            </div>
            <GameFolder
              v-if="apps.length"
              :apps="apps"
              :selected-name="selected?.name ?? null"
              @select="onSelect"
              @more="view = 'collection'"
            />
            <div v-if="selected" class="home-launch">
              <Btn
                variant="primary"
                size="lg"
                class="home-launch-btn"
                :disabled="launching !== null"
                :aria-busy="selectedBusy"
                :title="t('home.launchNamed', { name: selected?.name ?? '' })"
                :aria-label="t('home.launchNamed', { name: selected?.name ?? '' })"
                @click="launchSelected"
              >
                <Icon
                  :name="selectedBusy ? 'refresh' : 'player-play-filled'"
                  :size="selectedBusy ? 15 : 14"
                  :class="{ 'icon-spin': selectedBusy }"
                />
                <span class="home-launch-text">{{
                  selectedBusy ? t('home.launching') : t('home.launch')
                }}</span>
                <span v-if="launching === null" class="home-launch-key" aria-hidden="true"
                  >Enter</span
                >
              </Btn>
            </div>
          </div>
        </main>

        <!-- 侧栏展开时压在主区上的遮蔽罩：点它收起侧栏。
             显隐与能否接收点击由 main.css 的 :has() 规则决定，这里不判展开状态 -->
        <div class="sb-scrim" @click="collapseSidebar" />
      </div>

      <!-- 底部暗角按窗口定位：放在 .home 里会被 .main 的 padding 收进内容盒，
           右缘与底缘停在离窗口边 26px 处，与铺满整窗的背景图之间露出一条硬边 -->
      <div v-if="hasBackdrop && view === 'library'" class="home-scrim" aria-hidden="true" />

      <div
        v-if="view === 'library' && selected && gameVersionLabel"
        class="home-version"
        :class="{ 'on-backdrop': hasBackdrop }"
      >
        {{ gameVersionLabel }}
      </div>

      <AccountView v-model:open="accountOpen" @changed="onAccountChanged" />

      <AppEditDialog
        v-model:visible="dialogVisible"
        :app="editing"
        :taken-names="takenNames"
        @save="onSave"
        @delete="requestDelete"
      />

      <ModalDialog
        :open="pendingDelete !== null"
        :title="t('dialog.remove.title')"
        :width="380"
        @close="pendingDelete = null"
      >
        <p style="font-size: var(--fs-sm); color: var(--ink-2); line-height: 1.7">
          {{ t('dialog.remove.body', { name: pendingDelete?.name ?? '' }) }}
        </p>
        <template #footer>
          <span class="spacer" />
          <Btn @click="pendingDelete = null">{{ t('common.cancel') }}</Btn>
          <Btn variant="danger" @click="confirmDelete">{{ t('dialog.remove.confirm') }}</Btn>
        </template>
      </ModalDialog>

      <Menu
        v-if="menu"
        :x="menu.x"
        :y="menu.y"
        :items="menuItems"
        @select="onMenuSelect"
        @close="menu = null"
      />

      <ToastHost />
    </div>
  </NConfigProvider>
</template>
