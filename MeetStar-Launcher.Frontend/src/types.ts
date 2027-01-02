/** 启动器应用条目（serde camelCase，与 src-tauri/src/models.rs 的 LauncherApp 同形） */
export interface LauncherApp {
  version?: string | null
  instanceId?: string
  gameId?: string
  preferredPack?: string | null
  name: string
  executablePath: string
  arguments?: string | null
  workingDirectory?: string | null
  iconPath?: string | null
}

export interface InstalledMod {
  id: string
  name: string
  version: string | null
  compatibility?: 'match' | 'mismatch' | 'unknown'
  supportedVersion: string | null
  source: 'local' | 'steam' | 'paradox' | 'builtin'
  isAvailable: boolean
  iconPath?: string | null
}

/** 整合包保存启用模组 ID，数组顺序为加载顺序。 */
export interface Modpack {
  name: string
  modIds: string[]
}

export interface ModState {
  gameVersion?: string | null
  canSubscribe?: boolean
  mods: InstalledMod[]
  packs: Modpack[]
  dataDirectory: string
  warnings: string[]
  lockedPacks?: string[]
}

/** 冲突提示等级只用于展示。 */
export type ConflictSeverity = 'info' | 'review' | 'high'
/** HOI4 定义分析报告。解析不完整时保留可定位的警告。 */
export interface EventAnalysis {
  files: number
  definitions: number
  truncated: boolean
  warnings: {
    modId: string
    path: string
    line: number
    reason:
      'size' | 'tokens' | 'encoding' | 'syntax' | 'namespace' | 'translation' | 'translationSize'
  }[]
  groups: {
    id: string
    severity: ConflictSeverity
    acrossMods: boolean
    mixedTypes: boolean
    identical: boolean
    locations: {
      modId: string
      path: string
      line: number
      kind: string
      snippet: string
      samePath: boolean
      replaced: boolean
    }[]
  }[]
}

/** 当前分析请求的累计进度，复用数包含在已处理文件数中。 */
export interface ScanProgress {
  modId: string
  files: number
  reused: number
}
export interface ModAnalysis {
  localisation?: EventAnalysis
  orderChanges: [string, string][]
  focuses?: EventAnalysis
  events?: EventAnalysis
  issues: { kind: string; modId: string; dependency: string; candidates: string[] }[]
  suggestedOrder: string[] | null
  conflicts: { severity: ConflictSeverity; kind: string; path: string; modIds: string[] }[]
  warnings: string[]
}

export interface ModpackRevision {
  number: number
  timestamp: number
  pack: Modpack
  locks: Record<string, string> | null
}

/** 游戏库事件载荷里的条目（serde camelCase，与 src-tauri/src/domain/library.rs 的 GameItem 同形） */
export interface GameItem {
  instanceId?: string
  gameId?: string
  preferredPack?: string | null
  name: string
  executablePath: string
  arguments?: string | null
  workingDirectory?: string | null
  iconPath?: string | null
  initial: string
  version?: string | null
  lastLaunch?: number | null
  cover?: string | null
}

/** 一次启动记录；at 为 Unix 毫秒时间戳。 */
export interface LaunchRecord {
  name: string
  at: number
}

/**
 * 外观与行为设置的持久化形状（serde camelCase，与 src-tauri/src/models.rs 的
 * AppearanceSettings 同形）。宿主是外观权威，本地 localStorage 仅作首帧缓存
 * 与浏览器预览降级；字段缺省时按宿主归一化守卫的默认值回落。
 */
export interface AppearanceSettings {
  windowFrame: 'custom' | 'system' | 'customShadow'
  windowRadius: number
  /** "light" / "dark" */
  modListDensity?: 'standard' | 'compact'
  theme: string
  /** "acrylic" / "frosted" / "solid" */
  material: string
  /** "transparent" / "opaque" */
  surface: string
  /** "default" 或 #rrggbb */
  accent: string
  /** "none" / "grid" / "image" */
  backgroundKind: string
  /** 透明档叠多少窗口底色（0–100） */
  backgroundOpacity: number
  showGameArtworkInTransparent: boolean
  /** 「无」档的游戏页显示游戏背景图 */
  showGameArtworkInGrid: boolean
  /** 底图遮罩的不透明度（0–80） */
  backgroundDim: number
  /** 底图模糊半径（0–24px） */
  backgroundBlur: number
  /** 用户选的本机背景图路径；空串表示没有选图 */
  wallpaperPath: string
  /** 首页是否用选中游戏的横版库背景图 */
  homeArt: boolean
  /** 自定义首页标题；空串表示用语言包默认值 */
  homeTitle: string
  /** 自定义首页副标题；空串表示用语言包默认值 */
  homeTagline: string
  /** 启动时静默扫描本机已装的游戏 */
  independentGameConfig?: boolean
  scanOnStart: boolean
  /** "zh-CN" / "en-US" */
  locale: string
  /** 上次选中的游戏名；空串表示没有选中 */
  selectedGame: string
  /** 侧栏是否展开 */
  sidebarExpanded: boolean
  /** 侧栏展开时的宽度（208–380） */
  sidebarWidth: number
  /** 设置页上次停留的分区 */
  settingsSection: string
  /** 日志落盘阈值："debug" / "info" / "warn" / "error" */
  logRetentionDays?: number
  hideOnLaunch?: boolean
  memoryOptimization?: { enabled: boolean; games: Record<string, boolean> }
  toastPosition?: 'center' | 'right'
  closeBehavior?: 'ask' | 'tray' | 'exit'
  logLevel: string
  /** 最近一次启动记录，最新的在前 */
  launches: LaunchRecord[]
}
