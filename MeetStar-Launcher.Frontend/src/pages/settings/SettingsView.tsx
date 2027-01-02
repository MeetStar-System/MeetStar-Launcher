import { LauncherAgreement } from '../../app/ConsentDialog'
import SuccessMark from '../../components/ui/SuccessMark'
import SectionNav from '../../components/ui/SectionNav'
import Select from '../../components/ui/Select'
import IconButton from '../../components/ui/IconButton'
import GamepadIcon from '../../components/GamepadIcon'
import Slider from '../../components/ui/Slider'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocale } from '../../i18n/react'
import {
  savedMotionSpeed,
  motionSpeeds,
  setMotionSpeed,
  playFadeIn,
  playButtonRipple,
  playSettingsIcon,
  playDeleteMark,
  playEnter,
  useChangeTween,
  useCountUp,
  useForceMountPresence,
  useLayoutMotion,
} from '../../motion'
import { notify } from '../../components/ui/toast'
import { SUPPORTED_LOCALES, isAppLocale, translate } from '../../i18n'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import DropdownContent from '../../components/ui/DropdownContent'
import { projectOpen, teamLogins, type TeamLogin } from '../../api/gamePreferences'
import ModalDialog from '../../components/ui/ModalDialog'
import LoadingBar from '../../components/ui/LoadingBar'
import { SkeletonGroup, Skeleton } from '../../components/ui/Skeleton'
import Btn from '../../components/ui/Btn'
import Icon from '../../components/ui/Icon'
import Input from '../../components/ui/Input'
import Segmented from '../../components/ui/Segmented'
import Switch from '../../components/ui/Switch'
import AccentPicker from './AccentPicker'
import AboutMascots from './about/AboutMascots'
import LogManagement from './logs/LogManagement'
import PluginsView from './PluginsView'
import {
  ACCENT_PRESETS,
  DEFAULT_ACCENT,
  defaultAccentColor,
  readableInk,
  type AccentPreset,
} from '../../appearance/theme'
import type { BackgroundSettings } from '../../appearance/wallpaper'
import { HOME_TAGLINE_MAX, HOME_TITLE_MAX } from '../../i18n/home-copy'
import type { AppearanceSettings } from '../../types'
import './SettingsView.css'

interface SettingsViewProps {
  windowFrame: AppearanceSettings['windowFrame']
  windowRadius: number
  onUpdateFrame: (value: AppearanceSettings['windowFrame']) => void
  onPreviewRadius: (value: number) => void
  onSaveRadius: (value: number) => void
  scrollRef: React.RefObject<HTMLDivElement | null>
  section: SettingsSection
  onSelectSection: (value: SettingsSection) => void
  theme: 'light' | 'dark'
  material: 'acrylic' | 'frosted' | 'solid'
  /** 'default' 或 #rrggbb */
  accent: string
  background: BackgroundSettings
  /** 已保存背景图的 object URL；没有图片时为 null */
  wallpaperUrl: string | null
  /** 自定义首页标题；空串表示使用语言包默认值 */
  homeTitle: string
  /** 自定义首页副标题；空串表示使用语言包默认值 */
  homeTagline: string
  configPath: string
  desktop: boolean
  /** 正在扫描本机已装的 P 社游戏 */
  scanning: boolean
  gameCount: number
  running: string[]
  sharedConfig: boolean
  switchingConfig: boolean
  gameNames: string[]
  onConfigChange: (shared: boolean) => void
  scanOnStart: boolean
  hideOnLaunch: boolean
  memorySettings?: React.ReactNode
  toastPosition: 'center' | 'right'
  onHideOnLaunch: (value: boolean) => void
  onToastPosition: (value: 'center' | 'right') => void
  closeBehavior: NonNullable<AppearanceSettings['closeBehavior']>
  onCloseBehaviorChange: (value: NonNullable<AppearanceSettings['closeBehavior']>) => void
  logRetentionDays: number
  onRetentionChange: (days: number) => void
  /** 日志落盘阈值：'debug' / 'info' / 'warn' / 'error' */
  /** 首次拉取未结束：数量与配置路径显示骨架 */
  density?: 'standard' | 'compact'
  followSystem?: boolean
  onDensity?: (value: 'standard' | 'compact') => void
  onPreset?: (
    preset: {
      theme: 'system' | 'light' | 'dark'
      accent: string
      material: 'acrylic' | 'frosted' | 'solid'
    },
    origin: HTMLElement,
  ) => void
  onUpdateTheme: (value: 'light' | 'dark', origin: HTMLButtonElement) => void
  onUpdateMaterial: (value: 'acrylic' | 'frosted' | 'solid', origin: HTMLElement) => void
  onPreviewAccent: (value: string) => void
  onPreviewBackground: (value: BackgroundSettings) => void
  onUpdateAccent: (value: string) => void
  onUpdateBackground: (value: BackgroundSettings) => void
  onUpdateHomeTitle: (value: string) => void
  onUpdateHomeTagline: (value: string) => void
  onResetHomeCopy: () => void
  onUpdateScanOnStart: (value: boolean) => void
  developerMode: boolean
  onUpdateDeveloperMode: (value: boolean) => void
  onOpenFolder: () => void
  onScan: () => void
  onBackgroundFile: (file: File) => void
  onRemoveBackground: () => void
}

function CopyBuildButton({ copy }: { copy: () => Promise<boolean> }) {
  const { t } = useLocale()
  const [result, setResult] = useState(0)
  const request = useRef(0)
  useEffect(() => {
    if (!result) return
    const timer = window.setTimeout(() => setResult(0), 1500)
    return () => window.clearTimeout(timer)
  }, [result])
  return (
    <Btn
      onClick={async () => {
        const id = ++request.current
        const copied = await copy()
        if (request.current === id) setResult(copied ? id : 0)
      }}
    >
      {result ? <SuccessMark key={result} /> : <Icon name="copy" />}
      {t('release.developer.copy')}
    </Btn>
  )
}

function LinkedSettings({ open, children }: { open: boolean; children: React.ReactNode }) {
  const [hidden, ref] = useForceMountPresence(open, 'disclosure')
  if (hidden) return null
  return (
    <div ref={ref} inert={!open}>
      {children}
    </div>
  )
}

function LanguageLabel({ code }: { code: (typeof SUPPORTED_LOCALES)[number] }) {
  return (
    <>
      <span className="language-code" aria-hidden="true">
        {code.split('-')[0].toUpperCase()}
      </span>
      <span className="language-name">{translate(code, 'settings.language.nativeName')}</span>
    </>
  )
}

function LanguageSelector() {
  const { locale, t, setLocale } = useLocale()
  const [open, setOpen] = useState(false)
  // 调整窗口时内容区有缩放动效，收起菜单以免浮层在变换中反复测量锚点。
  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    window.addEventListener('resize', close)
    return () => window.removeEventListener('resize', close)
  }, [open])
  function setLocaleAndPersist(value: string) {
    if (!isAppLocale(value) || value === locale) return
    try {
      setLocale(value)
    } catch {
      notify(t('error.actionFailed'), { dismissible: true })
    }
  }
  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger
        className="language-trigger"
        aria-label={t('settings.language.title') + ' ' + t('settings.language.nativeName')}
      >
        <LanguageLabel code={locale} />
        <Icon name="chevron-right" className="language-chevron" size={14} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownContent
          className="language-menu"
          sideOffset={5}
          align="start"
          collisionPadding={12}
          aria-label={t('settings.language.title')}
        >
          <DropdownMenu.RadioGroup value={locale} onValueChange={setLocaleAndPersist}>
            {SUPPORTED_LOCALES.map((code) => (
              <DropdownMenu.RadioItem
                className="language-option"
                key={code}
                value={code}
                lang={code}
              >
                <LanguageLabel code={code} />
                <DropdownMenu.ItemIndicator>
                  <Icon name="check" size={16} />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function BackgroundSlider({
  label,
  value,
  max,
  unit,
  onCommit,
  onChange,
}: {
  label: string
  value: number
  max: number
  unit: '%' | 'px'
  onCommit: (value: number) => void
  onChange: (value: number) => void
}) {
  const formatted = `${value}${unit}`
  return (
    <label className="set-range">
      <span>{label}</span>
      <Slider
        label={label}
        value={value}
        max={max}
        text={formatted}
        onPreview={onChange}
        onCommit={onCommit}
      />
      <output>{formatted}</output>
    </label>
  )
}

export type SettingsSection = 'theme' | 'launcher' | 'games' | 'plugins' | 'logs' | 'about'

const SECTION_KEY = 'meetstar.settings.section'
const settingsEntranceBlocks = [
  '.appearance-previews > div',
  '.set-row',
  '.set-block',
  '.about-card',
  '.settings-panel-heading',
  '.plugins-list',
  '.log-toolbar',
  '.log-lines',
].join(', ')
const settingsLayoutBlocks = `${settingsEntranceBlocks}, .set-group, .settings-card, .set-control, .wallpaper-side, .about-tech-group`

const sections: { id: SettingsSection; label: string }[] = [
  { id: 'theme', label: 'settings.nav.theme' },
  { id: 'launcher', label: 'settings.nav.launcher' },
  { id: 'games', label: 'settings.nav.games' },
  { id: 'plugins', label: 'plugins.title' },
  { id: 'logs', label: 'logView.title' },
  { id: 'about', label: 'settings.nav.about' },
]

function SettingsIcon({ section }: { section: SettingsSection }) {
  if (section === 'games') return <GamepadIcon size={17} />
  return (
    <svg
      className="settings-nav-icon"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {section === 'theme' && (
        <>
          <ellipse data-part="ink" cx="6" cy="21" rx="4" ry="1" fill="currentColor" stroke="none" />
          <path
            data-part="stroke"
            d="M4 21q4 0 8-4"
            pathLength="1"
            strokeDasharray="1"
            opacity="0"
          />
          <g data-part="brush">
            <path d="M9 12 18.5 3a1.8 1.8 0 0 1 2.5 2.5L12 15Z" />
            <path d="M9 12c-5 0-3 4-6 6 5 1 9 0 9-3" />
          </g>
        </>
      )}
      {section === 'launcher' && (
        <g data-part="rocket">
          <Icon name="rocket" size={24} />
          <path data-part="exhaust" d="M2 16l-3 3m6 3-3 3" strokeWidth="1.5" opacity="0" />
        </g>
      )}
      {section === 'plugins' && (
        <>
          <path d="M12 7h-1V5a2 2 0 0 0-4 0v2H4a1 1 0 0 0-1 1v4h2a2 2 0 0 1 0 4H3v4a1 1 0 0 0 1 1h8v-5h1a2 2 0 0 0 0-4h-1Z" />
          <path
            data-part="right"
            d="M12 7h5a1 1 0 0 1 1 1v4h1a2 2 0 0 1 0 4h-1v4a1 1 0 0 1-1 1h-5v-5h1a2 2 0 0 0 0-4h-1Z"
          />
        </>
      )}
      {section === 'logs' && (
        <>
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5v5h5" />
          <path data-part="line" d="M9 9h1" />
          <path data-part="line" d="M9 13h6" />
          <path data-part="line" d="M9 17h6" />
        </>
      )}
      {section === 'about' && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path data-part="stem" d="M12 16v-4" />
          <circle data-part="dot" cx="12" cy="8" r="1.2" fill="currentColor" stroke="none" />
        </>
      )}
    </svg>
  )
}

function settingsSectionDirection(from: SettingsSection, to: SettingsSection): 1 | -1 {
  return sections.findIndex(({ id }) => id === to) > sections.findIndex(({ id }) => id === from)
    ? 1
    : -1
}

/** 恢复上次手动选择的设置分区，存储无效时显示外观。 */
export function readSettingsSection(): SettingsSection {
  try {
    const value = localStorage.getItem(SECTION_KEY)
    return sections.find(({ id }) => id === value)?.id ?? 'theme'
  } catch {
    // 存储不可用时停在默认分区
  }
  return 'theme'
}

const previewTones = ['success', 'info', 'error'] as const
const previewDialogs = ['confirm', 'danger', 'loading'] as const

function ComponentPreviews() {
  const { t } = useLocale()
  const [dialog, setDialog] = useState<(typeof previewDialogs)[number]>('confirm')
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const danger = dialog === 'danger'
  const deleteMark = useRef<SVGSVGElement>(null)
  const [deleting, setDeleting] = useState(false)

  function previewToast(tone: (typeof previewTones)[number]) {
    notify(t('release.developer.' + tone + 'Message'), { tone, dismissible: tone !== 'success' })
  }

  return (
    <>
      <div className="set-row component-previews">
        <div className="set-copy">
          <h3>{t('release.developer.notifications')}</h3>
        </div>
        <div className="set-control set-actions">
          {previewTones.map((tone) => (
            <Btn key={tone} onClick={() => previewToast(tone)}>
              {t('release.developer.' + tone)}
            </Btn>
          ))}
          <Btn
            onClick={() =>
              notify(t('release.developer.undoMessage'), { undo: () => Promise.resolve() })
            }
          >
            {t('release.developer.undo')}
          </Btn>
          <Btn onClick={() => previewTones.forEach(previewToast)}>
            {t('release.developer.stack')}
          </Btn>
        </div>
      </div>
      <div className="set-row component-previews">
        <div className="set-copy">
          <h3>{t('release.developer.dialogs')}</h3>
        </div>
        <div className="set-control set-actions">
          {previewDialogs.map((kind) => (
            <Btn
              key={kind}
              onClick={(event) => {
                trigger.current = event.currentTarget
                setDialog(kind)
                setOpen(true)
              }}
            >
              {t('release.developer.' + kind)}
            </Btn>
          ))}
        </div>
      </div>
      <ModalDialog
        compact
        open={open}
        onClose={() => {
          if (!deleting) setOpen(false)
        }}
        originRef={trigger}
        title={t('release.developer.' + dialog)}
        tone={danger ? 'danger' : 'default'}
        deleteMarkRef={danger ? deleteMark : undefined}
        footer={
          <>
            <Btn data-dialog-cancel disabled={deleting} onClick={() => setOpen(false)}>
              {t(dialog === 'loading' ? 'common.close' : 'common.cancel')}
            </Btn>
            {dialog !== 'loading' && (
              <Btn
                variant={danger ? 'danger' : 'primary'}
                disabled={deleting}
                aria-busy={deleting}
                onClick={async () => {
                  if (danger) {
                    setDeleting(true)
                    await playDeleteMark(deleteMark.current)
                    setDeleting(false)
                  }
                  setOpen(false)
                  notify(t('release.developer.confirmed'))
                }}
              >
                {t(danger ? 'common.delete' : 'common.confirm')}
              </Btn>
            )}
          </>
        }
      >
        {dialog === 'loading' ? (
          <>
            <LoadingBar label={t('common.loading')} width={320} />
            <SkeletonGroup shapes={['line', 'line', 'line']} aria-busy="true" />
          </>
        ) : (
          <p>
            {t(danger ? 'release.developer.dangerMessage' : 'release.developer.confirmMessage')}
          </p>
        )}
      </ModalDialog>
    </>
  )
}

/** 调试页沿用设置中的构建信息、日志等级和组件预览。 */
export function DebugTools(props: {
  logLevel: string
  onUpdateLogLevel: (value: string) => void
  onCopyBuildInfo: () => Promise<boolean>
  onReplayEntrance: () => void
}) {
  const { t } = useLocale()
  const logLevelOptions = [
    { value: 'error', label: t('settings.logLevel.error') },
    { value: 'warn', label: t('settings.logLevel.warn') },
    { value: 'info', label: t('settings.logLevel.info') },
    { value: 'debug', label: t('settings.logLevel.debug') },
  ]

  return (
    <div className="set-group">
      <div className="set-row">
        <h3>{t('settings.logLevel.title')}</h3>
        <Segmented
          label={t('settings.logLevel.title')}
          value={props.logLevel}
          options={logLevelOptions}
          onChange={props.onUpdateLogLevel}
        />
      </div>
      <div className="set-row">
        <CopyBuildButton copy={props.onCopyBuildInfo} />
        <Btn onClick={props.onReplayEntrance}>{t('release.developer.replay')}</Btn>
      </div>
      <ComponentPreviews />
    </div>
  )
}
export default function SettingsView(props: SettingsViewProps) {
  const { t, locale } = useLocale()
  const [speed, updateSpeed] = useState(savedMotionSpeed)
  const speedLabel = speed === '0' ? t('settings.motion.off') : speed + '×'
  const { section, onSelectSection, scrollRef } = props
  const fileInputRef = useRef<HTMLInputElement>(null)

  function selectSection(value: SettingsSection) {
    onSelectSection(value)
    try {
      localStorage.setItem(SECTION_KEY, value)
    } catch {
      // 记不住分区只影响下次打开时的落点
    }
  }

  const presets = [
    { theme: 'light', accent: ACCENT_PRESETS[1].choice, material: 'solid' },
    { theme: 'dark', accent: ACCENT_PRESETS[2].choice, material: 'frosted' },
    { theme: 'system', accent: DEFAULT_ACCENT, material: 'acrylic' },
  ] as const
  const presetRow = useRef<HTMLDivElement>(null)
  const currentPreset = presets.find(
    (p) =>
      p.theme === (props.followSystem ? 'system' : props.theme) &&
      p.material === props.material &&
      p.accent === props.accent,
  )
  const themeOptions = [
    { value: 'light', label: t('settings.theme.light') },
    { value: 'dark', label: t('settings.theme.dark') },
  ] as const

  const materialOptions = [
    { value: 'acrylic', label: t('settings.material.acrylic') },
    { value: 'frosted', label: t('settings.material.frosted') },
    { value: 'solid', label: t('settings.material.solid') },
  ] as const

  const accentPresets: readonly AccentPreset[] = ACCENT_PRESETS

  const currentAccent =
    props.accent === DEFAULT_ACCENT ? DEFAULT_ACCENT : props.accent.toLowerCase()

  const customAccent =
    currentAccent !== DEFAULT_ACCENT ? currentAccent : defaultAccentColor(props.theme)

  const isCustom =
    currentAccent !== DEFAULT_ACCENT &&
    !accentPresets.some((preset) => preset.choice === currentAccent)

  /** 默认色在深色档比亮色档亮一档，色板要跟着显示实际值 */
  function swatch(preset: AccentPreset) {
    const color = preset.choice === DEFAULT_ACCENT ? defaultAccentColor(props.theme) : preset.value
    return { background: color, color: readableInk(color) }
  }

  function presetLabel(id: string) {
    return translate(locale, `settings.accent.presets.${id}`)
  }

  const backgroundOptions = [
    { value: 'none', label: t('settings.background.transparent') },
    { value: 'grid', label: t('settings.background.grid') },
    { value: 'image', label: t('settings.background.image') },
  ]

  const hasWallpaper = !!props.wallpaperUrl
  const hasHomeCopy = !!props.homeTitle || !!props.homeTagline

  function setBackground(patch: Partial<BackgroundSettings>) {
    props.onUpdateBackground({ ...props.background, ...patch })
  }

  function onKind(value: string) {
    const kind = value === 'image' || value === 'none' ? value : 'grid'
    if (kind === 'image' && !hasWallpaper) {
      pickFile()
      return
    }
    setBackground({ kind })
  }

  function pickFile() {
    fileInputRef.current?.click()
  }

  function onFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.target
    const file = input.files?.[0]
    if (file) props.onBackgroundFile(file)
    input.value = ''
  }

  /** 英文语言包用 `单数 | 复数` 两条候选，按数量选一条；中文包只有一条 */
  const formatCount = (value: number): string => {
    const template = t('settings.library.count')
    const choice = template.includes('|')
      ? template.split('|')[value === 1 ? 0 : 1].trim()
      : template
    return choice.replace('{count}', String(value))
  }
  const countRef = useCountUp(props.gameCount, formatCount)

  const widePanel = section === 'plugins' || section === 'logs'
  const panelRef = useLayoutMotion(true, settingsLayoutBlocks)
  const previousSection = useRef(section)
  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    if (previousSection.current === section) return
    const direction = settingsSectionDirection(previousSection.current, section)
    previousSection.current = section
    if (scrollRef.current) scrollRef.current.scrollTop = 0

    // 父层透明度和滤镜会隔断卡片对壁纸的采样，分区切换只移动面板。
    const tween = playEnter(panel, 'settingsSlide', { offsetY: direction * 10 })
    return () => {
      tween.progress(1).kill()
    }
  }, [panelRef, section, scrollRef])

  /** 壁纸图换源后淡入；空 → 图、图 → 替换图都算一次变化 */
  const wallpaperOptionsRef = useChangeTween<HTMLDivElement>(props.background.kind, (element) =>
    playFadeIn(element),
  )

  const sectionLabel = sections.find(({ id }) => id === section)?.label ?? 'settings.title'

  return (
    <section className="settings" lang={locale}>
      <header data-stage-layer="title" className="settings-head">
        <h1 className="page-title">{t('settings.title')}</h1>
      </header>

      <div className="settings-layout">
        <SectionNav section={section} label={t('settings.title')}>
          {sections.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-controls="settings-panel"
              aria-current={section === item.id ? 'page' : undefined}
              onPointerEnter={(event) => {
                if (event.pointerType === 'mouse') playSettingsIcon(event.currentTarget)
              }}
              onClick={(event) => {
                playSettingsIcon(event.currentTarget)
                selectSection(item.id)
              }}
              onClickCapture={playButtonRipple}
              data-section={item.id}
            >
              <SettingsIcon section={item.id} />
              <span>{t(item.label)}</span>
            </button>
          ))}
        </SectionNav>

        <div className="settings-content" ref={scrollRef} id="settings-panel">
          <div
            ref={panelRef}
            className={`settings-panel${widePanel ? ' settings-panel-wide' : ''}`}
          >
            {!widePanel && <h2 className="settings-section-title">{t(sectionLabel)}</h2>}
            {section === 'theme' && (
              <>
                <div className="set-group">
                  <div className="set-row" ref={presetRow}>
                    <div className="set-copy">
                      <h3>{t('settings.theme.preset')}</h3>
                    </div>
                    <Select
                      label={t('settings.theme.preset')}
                      value={currentPreset?.theme ?? ''}
                      options={[
                        ...(!currentPreset
                          ? [{ value: '' as const, label: t('settings.theme.custom') }]
                          : []),
                        ...presets.map((p) => ({
                          value: p.theme,
                          label: t(`settings.theme.${p.theme}`),
                        })),
                      ]}
                      onChange={(value) => {
                        const preset = presets.find((p) => p.theme === value)
                        if (preset && presetRow.current) props.onPreset?.(preset, presetRow.current)
                      }}
                    />
                  </div>
                  <div className="set-row">
                    <div className="set-copy">
                      <h3>{t('settings.theme.density')}</h3>
                    </div>
                    <Segmented
                      label={t('settings.theme.density')}
                      value={props.density ?? 'standard'}
                      options={(['standard', 'compact'] as const).map((value) => ({
                        value,
                        label: t(`settings.theme.${value}`),
                      }))}
                      onChange={(value) => props.onDensity?.(value)}
                    />
                  </div>
                  <div className="appearance-previews">
                    <div>
                      <h3>{t('settings.theme.title')}</h3>
                      <div
                        className="appearance-options"
                        role="radiogroup"
                        aria-label={t('settings.theme.title')}
                      >
                        {themeOptions.map(({ value, label }) => (
                          <button
                            key={value}
                            type="button"
                            role="radio"
                            value={value}
                            aria-checked={props.theme === value}
                            onClick={(event) => props.onUpdateTheme(value, event.currentTarget)}
                          >
                            <span className="sample-window" aria-hidden="true">
                              <span />
                            </span>
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <h3>{t('settings.material.title')}</h3>
                      <div
                        className="appearance-options"
                        role="radiogroup"
                        aria-label={t('settings.material.title')}
                      >
                        {materialOptions.map(({ value, label }) => (
                          <button
                            key={value}
                            type="button"
                            role="radio"
                            value={value}
                            aria-checked={props.material === value}
                            onClick={(event) => {
                              const button = event.currentTarget
                              props.onUpdateMaterial(
                                value,
                                button.querySelector<HTMLElement>('.sample-material-pane') ??
                                  button,
                              )
                            }}
                          >
                            <span className="sample-material" aria-hidden="true">
                              <span className="sample-material-pane" />
                            </span>
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="set-row">
                    <div className="set-copy">
                      <h3>{t('settings.accent.title')}</h3>
                    </div>
                    <div
                      className="accent-row"
                      role="group"
                      aria-label={t('settings.accent.title')}
                    >
                      {accentPresets.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"

                          className={`accent-swatch${currentAccent === preset.choice ? ' active' : ''}`}
                          style={swatch(preset)}
                          aria-pressed={currentAccent === preset.choice}
                          aria-label={t('settings.accent.use').replace(
                            '{name}',
                            presetLabel(preset.id),
                          )}
                          onClick={() => props.onUpdateAccent(preset.choice)}
                        >
                          <Icon name="check" size={14} />
                        </button>
                      ))}

                      <AccentPicker
                        color={customAccent}
                        active={isCustom}
                        onPreview={props.onPreviewAccent}
                        onChange={props.onUpdateAccent}
                      />
                      <Btn
                        size="sm"
                        variant="ghost"
                        disabled={currentAccent === DEFAULT_ACCENT}
                        onClick={() => props.onUpdateAccent(DEFAULT_ACCENT)}
                      >
                        {t('settings.accent.reset')}
                      </Btn>
                    </div>
                  </div>
                </div>
                <div className="set-group">
                  <div className="set-block window-settings">
                    <div className="set-block-head">
                      <div className="set-copy">
                        <h3>{t('settings.window.title')}</h3>
                        <p>{t(`settings.window.${props.windowFrame}Hint`)}</p>
                      </div>
                      <Segmented<AppearanceSettings['windowFrame']>
                        label={t('settings.window.title')}
                        value={props.windowFrame}
                        options={[
                          { value: 'custom', label: t('settings.window.custom') },
                          { value: 'customShadow', label: t('settings.window.customShadow') },
                          { value: 'system', label: t('settings.window.system') },
                        ]}
                        onChange={props.onUpdateFrame}
                      />
                    </div>
                    <LinkedSettings open={props.windowFrame === 'custom'}>
                      <div className="set-block-body">
                        <BackgroundSlider
                          label={t('settings.window.radius')}
                          value={props.windowRadius}
                          max={32}
                          unit="px"
                          onChange={props.onPreviewRadius}
                          onCommit={props.onSaveRadius}
                        />
                      </div>
                    </LinkedSettings>
                  </div>
                  <div className="set-block background-settings">
                    <div className="set-block-head">
                      <div className="set-copy">
                        <h3>{t('settings.background.title')}</h3>
                      </div>
                      <Segmented
                        label={t('settings.background.title')}
                        value={props.background.kind}
                        options={backgroundOptions}
                        onChange={onKind}
                      />
                    </div>

                    <div className="wallpaper">
                      <div className="wallpaper-side">
                        <div className="wallpaper-actions">
                          <Btn size="sm" onClick={pickFile}>
                            <Icon name="photo" size={13} />
                            {hasWallpaper
                              ? t('settings.background.replace')
                              : t('settings.background.pick')}
                          </Btn>
                          {hasWallpaper && (
                            <Btn size="sm" variant="ghost" onClick={props.onRemoveBackground}>
                              {t('settings.background.remove')}
                            </Btn>
                          )}
                        </div>
                        <p className="wallpaper-hint">{t('settings.background.hint')}</p>
                        {props.background.kind === 'none' && (
                          <div ref={wallpaperOptionsRef} className="wallpaper-tweaks">
                            <div className="wallpaper-option">
                              <span>{t('settings.background.showGameArtwork')}</span>
                              <Switch
                                label={t('settings.background.showGameArtwork')}
                                checked={props.background.showGameArtworkInTransparent}
                                onCheckedChange={(value) =>
                                  setBackground({ showGameArtworkInTransparent: value })
                                }
                              />
                            </div>
                            {/* opacity 只控制底色浓度，透明档游戏图浓度走独立图层变量，标签不随开关切换 */}
                            <BackgroundSlider
                              label={t('settings.background.opacity')}
                              value={props.background.opacity}
                              max={100}
                              unit="%"
                              onChange={(value) =>
                                props.onPreviewBackground({ ...props.background, opacity: value })
                              }
                              onCommit={(value) => setBackground({ opacity: value })}
                            />
                          </div>
                        )}

                        {props.background.kind === 'grid' && (
                          <div ref={wallpaperOptionsRef} className="wallpaper-tweaks">
                            <div className="wallpaper-option">
                              <span>{t('settings.background.showGameArtwork')}</span>
                              <Switch
                                label={t('settings.background.showGameArtwork')}
                                checked={props.background.showGameArtworkInGrid}
                                onCheckedChange={(value) =>
                                  setBackground({ showGameArtworkInGrid: value })
                                }
                              />
                            </div>
                          </div>
                        )}

                        {props.background.kind === 'image' && hasWallpaper && (
                          <div ref={wallpaperOptionsRef} className="wallpaper-tweaks">
                            <BackgroundSlider
                              label={t('settings.background.dim')}
                              value={props.background.dim}
                              max={80}
                              unit="%"
                              onChange={(value) =>
                                props.onPreviewBackground({ ...props.background, dim: value })
                              }
                              onCommit={(value) => setBackground({ dim: value })}
                            />
                            <BackgroundSlider
                              label={t('settings.background.blur')}
                              value={props.background.blur}
                              max={24}
                              unit="px"
                              onChange={(value) =>
                                props.onPreviewBackground({ ...props.background, blur: value })
                              }
                              onCommit={(value) => setBackground({ blur: value })}
                            />
                          </div>
                        )}
                      </div>
                    </div>

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      hidden
                      onChange={onFileChange}
                    />
                  </div>

                  <div className="set-block">
                    <div className="set-block-head">
                      <div className="set-copy">
                        <h3>{t('settings.homeCopy.title')}</h3>
                      </div>
                      <Btn
                        size="sm"
                        variant="ghost"
                        disabled={!hasHomeCopy}
                        onClick={props.onResetHomeCopy}
                      >
                        {t('settings.homeCopy.reset')}
                      </Btn>
                    </div>

                    <div className="home-copy-fields">
                      <label className="home-copy-field">
                        <span>{t('settings.homeCopy.titleLabel')}</span>
                        <Input
                          value={props.homeTitle}
                          maxLength={HOME_TITLE_MAX}
                          placeholder={t('home.title')}
                          aria-label={t('settings.homeCopy.titleLabel')}
                          onChange={(event) => props.onUpdateHomeTitle(event.target.value)}
                        />
                      </label>
                      <label className="home-copy-field">
                        <span>{t('settings.homeCopy.taglineLabel')}</span>
                        <Input
                          value={props.homeTagline}
                          maxLength={HOME_TAGLINE_MAX}
                          placeholder={t('home.tagline')}
                          aria-label={t('settings.homeCopy.taglineLabel')}
                          onChange={(event) => props.onUpdateHomeTagline(event.target.value)}
                        />
                      </label>
                    </div>
                  </div>
                </div>
              </>
            )}

            {section === 'launcher' && (
              <div className="set-group launcher-settings">
                <div className="set-row">
                  <div className="set-copy">
                    <h3>{t('settings.language.title')}</h3>
                  </div>
                  <LanguageSelector />
                </div>
                <div className="set-row">
                  <div className="set-copy">
                    <h3>{t('settings.closeBehavior.label')}</h3>
                  </div>
                  <Select
                    label={t('settings.closeBehavior.label')}
                    value={props.closeBehavior}
                    options={(['ask', 'tray', 'exit'] as const).map((value) => ({
                      value,
                      label: t(`settings.closeBehavior.${value}`),
                    }))}
                    onChange={props.onCloseBehaviorChange}
                  />
                </div>
                <div className="set-row">
                  <div className="set-copy">
                    <h3>{t('sessions.hide')}</h3>
                  </div>
                  <Switch
                    checked={props.hideOnLaunch}
                    onCheckedChange={props.onHideOnLaunch}
                    label={t('sessions.hide')}
                  />
                </div>
                {props.memorySettings}
                <div className="set-row">
                  <div className="set-copy">
                    <h3>{t('sessions.position')}</h3>
                  </div>
                  <Select
                    value={props.toastPosition}
                    label={t('sessions.position')}
                    options={(['center', 'right'] as const).map((value) => ({
                      value,
                      label: t(`sessions.${value}`),
                    }))}
                    onChange={props.onToastPosition}
                  />
                </div>
                <div className="set-row">
                  <div className="set-copy">
                    <h3>{t('settings.motion.title')}</h3>
                    <p className="speed-hint">{t('settings.motion.description')}</p>
                    <p className="speed-reduced">{t('settings.motion.reduced')}</p>
                  </div>
                  <div className="set-control set-range speed-range">
                    <Slider
                      label={t('settings.motion.title')}
                      value={motionSpeeds.indexOf(speed)}
                      max={motionSpeeds.length - 1}
                      text={speedLabel}
                      onPreview={(index) => updateSpeed(motionSpeeds[index])}
                      onCommit={(index) => {
                        try {
                          setMotionSpeed(motionSpeeds[index])
                        } catch {
                          updateSpeed(savedMotionSpeed())
                          notify(t('error.actionFailed'), { dismissible: true })
                        }
                      }}
                    />
                    <output>{speedLabel}</output>
                  </div>
                </div>
                <div className="set-row">
                  <div className="set-copy">
                    <h3>{t('settings.shareConfig.title')}</h3>
                    <p>{t('settings.shareConfig.description')}</p>
                    <p>
                      {t(
                        props.running.length || props.switchingConfig
                          ? 'settings.shareConfig.busy'
                          : 'settings.shareConfig.warning',
                      )}
                    </p>
                    {!props.sharedConfig && props.gameNames.length > 0 && (
                      <p>
                        {t('settings.shareConfig.games', { names: props.gameNames.join(', ') })}
                      </p>
                    )}
                  </div>
                  <div className="set-control">
                    <Switch
                      label={t('settings.shareConfig.title')}
                      checked={props.sharedConfig}
                      disabled={props.switchingConfig || props.running.length > 0}
                      onCheckedChange={props.onConfigChange}
                    />
                  </div>
                </div>
                <div className="set-row">
                  <div className="set-copy">
                    <h3>{t('settings.config.title')}</h3>
                    {props.configPath && <p className="mono selectable">{props.configPath}</p>}
                  </div>
                  <div className="set-control">
                    <IconButton
                      icon="folder"
                      tooltipSide="top"
                      label={t('settings.config.open')}
                      disabled={!props.desktop}
                      onClick={props.onOpenFolder}
                    />
                  </div>
                </div>
                <div className="set-row">
                  <div className="set-copy">
                    <h3>{t('release.developer.title')}</h3>
                    <p>{t('release.developer.description')}</p>
                  </div>
                  <div className="set-control">
                    <Switch
                      label={t('release.developer.title')}
                      checked={props.developerMode}
                      onCheckedChange={props.onUpdateDeveloperMode}
                    />
                  </div>
                </div>
              </div>
            )}
            {section === 'games' && (
              <div className="set-group">
                <div className="set-row">
                  <div className="set-copy game-library-label">
                    <h3>{t('settings.library.title')}</h3>
                    <span ref={countRef} className="set-count">
                      {formatCount(props.gameCount)}
                    </span>
                  </div>
                  <div className="set-control set-actions">
                    <IconButton
                      icon="refresh"
                      tooltipSide="top"
                      label={
                        props.scanning ? t('settings.library.scanning') : t('settings.library.scan')
                      }
                      busy={props.scanning}
                      disabled={props.scanning || !props.desktop}
                      onClick={props.onScan}
                    />
                  </div>
                </div>

                <div className="set-row">
                  <div className="set-copy">
                    <h3>{t('settings.library.autoScan')}</h3>
                  </div>
                  <div className="set-control">
                    <Switch
                      checked={props.scanOnStart}
                      onCheckedChange={props.onUpdateScanOnStart}
                      label={t('settings.library.autoScan')}
                      disabled={!props.desktop}
                    />
                  </div>
                </div>
              </div>
            )}

            {section === 'plugins' && <PluginsView />}

            {section === 'logs' && (
              <LogManagement
                desktop={props.desktop}
                developerMode={false}
                days={props.logRetentionDays}
                onDays={props.onRetentionChange}
              />
            )}

            {section === 'about' && <AboutSection />}
          </div>
        </div>
      </div>
    </section>
  )
}

const aboutTechnologyGroups = [
  { id: 'desktop', entries: ['rust', 'tauri'] },
  { id: 'frontend', entries: ['react', 'typescript', 'radix', 'gsap'] },
  { id: 'tooling', entries: ['vite', 'vitest'] },
]

// 只保留固定成员成功加载的图片，返回关于页时直接复用已解码的节点。
const teamAvatars = new Map<TeamLogin, HTMLImageElement>()

function TeamMember({ login, onOpen }: { login: TeamLogin; onOpen: () => void }) {
  const [loaded, setLoaded] = useState(() => teamAvatars.has(login))
  const host = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const cached = teamAvatars.get(login)
    const image = cached ?? new Image()
    if (!cached) {
      image.alt = ''
      image.hidden = true
      image.referrerPolicy = 'no-referrer'
      image.onload = () => {
        teamAvatars.set(login, image)
        image.hidden = false
        setLoaded(true)
      }
      image.src = `https://github.com/${login}.png?size=96`
    }
    host.current?.append(image)
    return () => {
      image.onload = null
      image.remove()
    }
  }, [login])
  return (
    <li>
      <button
        type="button"
        className="team-member"
        onClick={onOpen}
        aria-label={login + ' · GitHub'}
      >
        <span className="team-avatar" aria-hidden="true">
          {!loaded && <Skeleton shape="circle" width="100%" height="100%" />}
          <span ref={host} />
        </span>
        {login}
      </button>
    </li>
  )
}

function TeamCard() {
  const { t } = useLocale()
  const [failed, setFailed] = useState(false)
  function open(target: TeamLogin | 'bilibili' | 'organization') {
    setFailed(false)
    void projectOpen(target).catch(() => setFailed(true))
  }
  return (
    <section className="settings-card about-card about-team" aria-labelledby="about-team">
      <h3 id="about-team">{t('settings.about.team')}</h3>
      <div className="team-links">
        <button
          type="button"
          className="icon-btn"
          title={t('settings.about.github')}
          aria-label={t('settings.about.github')}
          onClick={() => open('organization')}
        >
          <Icon name="brand-github" size={19} />
        </button>
        <button
          type="button"
          className="icon-btn"
          title={t('settings.about.bilibili')}
          aria-label={t('settings.about.bilibili')}
          onClick={() => open('bilibili')}
        >
          <Icon name="brand-bilibili" size={19} />
        </button>
      </div>
      {failed && <p role="alert">{t('error.linkError')}</p>}
      <p>{t('settings.about.teamIntro')}</p>
      <ul>
        {teamLogins.map((login) => (
          <TeamMember key={login} login={login} onOpen={() => open(login)} />
        ))}
      </ul>
    </section>
  )
}

function AboutSection() {
  const { t, locale } = useLocale()
  // 版本取打包时由 vite.config.ts 注入的快照，发布后可以用它定位构建来源。
  const appVersion = `v${__APP_VERSION__}`
  const appCommit = __APP_COMMIT__ === 'unknown' ? '' : __APP_COMMIT__
  const appCommitDate = __APP_COMMIT_DATE__
  const buildTime = (() => {
    try {
      return new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(__APP_BUILD_TIME__))
    } catch {
      return __APP_BUILD_TIME__
    }
  })()

  return (
    <div className="about-page">
      <section className="settings-card about-card" aria-labelledby="about-product-name">
        <div className="about-product">
          <div className="about-emblem" aria-hidden="true">
            <span className="about-star" />
          </div>
          <div className="about-intro">
            <div className="about-name">
              <h3 id="about-product-name">{t('settings.about.name')}</h3>
              <span className="about-version">
                <span>{t('settings.about.version')} </span>
                <code className="selectable">{appVersion}</code>
              </span>
              <span className="release-channel">
                {t(`release.channels.${__APP_RELEASE_CHANNEL__}`)}
              </span>
            </div>
            <p>{t('settings.about.description')}</p>
            <LauncherAgreement />
          </div>
          <AboutMascots />
        </div>
        <dl className="about-facts">
          <div>
            <dt>{t('settings.about.commit')}</dt>
            <dd>
              {appCommit ? (
                <code className="selectable">{appCommit}</code>
              ) : (
                t('settings.about.commitUnavailable')
              )}
              {appCommitDate && <span className="about-note">{appCommitDate}</span>}
              {appCommit && __APP_DIRTY__ && (
                <span className="about-note">{t('settings.about.dirty')}</span>
              )}
            </dd>
          </div>
          <div>
            <dt>{t('settings.about.buildTime')}</dt>
            <dd>
              <time dateTime={__APP_BUILD_TIME__}>{buildTime}</time>
            </dd>
          </div>
          <div>
            <dt>{t('settings.about.license')}</dt>
            <dd>{t('settings.about.licenseValue')}</dd>
          </div>
        </dl>
      </section>

      <TeamCard />

      <section className="settings-card about-card" aria-labelledby="about-technology">
        <h3 id="about-technology">{t('settings.about.stack')}</h3>
        <div className="about-tech-groups">
          {aboutTechnologyGroups.map(({ id, entries }) => (
            <div className="about-tech-group" key={id}>
              <h4>{t(`settings.about.technology.${id}`)}</h4>
              <dl className="about-tech-list">
                {entries.map((entry) => (
                  <div key={entry}>
                    <dt>{t(`settings.about.technology.${entry}.name`)}</dt>
                    <dd>{t(`settings.about.technology.${entry}.role`)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
