import { useMemo, useRef, useState } from 'react'
import { useLocale } from '../i18n/react'
import { playFadeIn, useChangeTween, useCountUp, useEnter, useViewPresence } from '../motion'
import { persistLocale, SUPPORTED_LOCALES, currentLocale, translate } from '../i18n'
import type { AppLocale } from '../i18n'
import Btn from './ui/Btn'
import Icon from './ui/Icon'
import Input from './ui/Input'
import Segmented from './ui/Segmented'
import Switch from './ui/Switch'
import { SkeletonGroup } from './ui/Skeleton'
import {
  ACCENT_PRESETS,
  DEFAULT_ACCENT,
  defaultAccentColor,
  readableInk,
  type AccentPreset,
} from '../theme'
import type { BackgroundSettings } from '../wallpaper'
import { HOME_TAGLINE_MAX, HOME_TITLE_MAX } from '../home-copy'
import './css/SettingsView.css'

interface SettingsViewProps {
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
  scanOnStart: boolean
  /** 日志落盘阈值：'debug' / 'info' / 'warn' / 'error' */
  logLevel: string
  /** 首次拉取未结束：数量与配置路径显示骨架 */
  loading: boolean
  onUpdateTheme: (value: 'light' | 'dark') => void
  onUpdateMaterial: (value: 'acrylic' | 'frosted' | 'solid') => void
  onUpdateAccent: (value: string) => void
  onUpdateBackground: (value: BackgroundSettings) => void
  onUpdateHomeTitle: (value: string) => void
  onUpdateHomeTagline: (value: string) => void
  onResetHomeCopy: () => void
  onUpdateScanOnStart: (value: boolean) => void
  onUpdateLogLevel: (value: string) => void
  onOpenFolder: () => void
  onScan: () => void
  onBackgroundFile: (file: File) => void
  onRemoveBackground: () => void
}

type Section = 'theme' | 'launcher' | 'games' | 'about'

const SECTION_KEY = 'meetstar.settings.section'

const sections: { id: Section; icon: string; label: string }[] = [
  { id: 'theme', icon: 'palette', label: 'settings.nav.theme' },
  { id: 'launcher', icon: 'rocket', label: 'settings.nav.launcher' },
  { id: 'games', icon: 'device-gamepad-2', label: 'settings.nav.games' },
  { id: 'about', icon: 'info-circle', label: 'settings.nav.about' },
]

function readSection(): Section {
  try {
    const value = localStorage.getItem(SECTION_KEY)
    if (value === 'theme' || value === 'launcher' || value === 'games' || value === 'about') {
      return value
    }
  } catch {
    // 存储不可用时停在默认分区
  }
  return 'theme'
}

export default function SettingsView(props: SettingsViewProps) {
  const { t, locale } = useLocale()
  const [section, setSectionState] = useState<Section>(readSection)
  const fileInputRef = useRef<HTMLInputElement>(null)

  function selectSection(value: Section) {
    setSectionState(value)
    try {
      localStorage.setItem(SECTION_KEY, value)
    } catch {
      // 记不住分区只影响下次打开时的落点
    }
  }

  // 语言项直接写语言自己的名字：中文用户在英文界面里也找得到「中文」
  const languageOptions = useMemo(
    () =>
      SUPPORTED_LOCALES.map((value) => ({
        value,
        label: value === 'zh-CN' ? '中文' : 'English',
      })),
    [],
  )

  const themeOptions = [
    { value: 'light', label: t('settings.theme.light') },
    { value: 'dark', label: t('settings.theme.dark') },
  ]

  const logLevelOptions = [
    { value: 'error', label: t('settings.logLevel.error') },
    { value: 'warn', label: t('settings.logLevel.warn') },
    { value: 'info', label: t('settings.logLevel.info') },
    { value: 'debug', label: t('settings.logLevel.debug') },
  ]

  const materialOptions = [
    { value: 'acrylic', label: t('settings.material.acrylic') },
    { value: 'frosted', label: t('settings.material.frosted') },
    { value: 'solid', label: t('settings.material.solid') },
  ]

  const accentPresets: readonly AccentPreset[] = ACCENT_PRESETS

  const currentAccent = props.accent === DEFAULT_ACCENT ? DEFAULT_ACCENT : props.accent.toLowerCase()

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
    { value: 'grid', label: t('settings.background.grid') },
    { value: 'image', label: t('settings.background.image') },
  ]

  const hasWallpaper = props.background.kind === 'image' && !!props.wallpaperUrl
  const hasHomeCopy = !!props.homeTitle || !!props.homeTagline

  function setBackground(patch: Partial<BackgroundSettings>) {
    props.onUpdateBackground({ ...props.background, ...patch })
  }

  function onKind(value: string) {
    const kind = value === 'image' ? 'image' : 'grid'
    setBackground({ kind })
    if (kind === 'image' && !props.wallpaperUrl) pickFile()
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

  function setLocaleAndPersist(value: AppLocale) {
    persistLocale(value)
    window.location.reload()
  }

  // 版本信息打包时由 vite define 注入（见 vite.config.ts）；运行时读不到 Git，
  // 所以构建后再改代码不会改变这里显示的值
  const appVersion = `v${__APP_VERSION__}`
  const appCommit = __APP_COMMIT__
  const appCommitDate = __APP_COMMIT_DATE__
  const appDirty = __APP_DIRTY__
  const commitLabel = appCommitDate ? `${appCommit} · ${appCommitDate}` : appCommit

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

  /** 英文语言包用 `单数 | 复数` 两条候选，按数量选一条；中文包只有一条 */
  const formatCount = (value: number): string => {
    const template = t('settings.library.count')
    const choice = template.includes('|')
      ? template.split('|')[value === 1 ? 0 : 1].trim()
      : template
    return choice.replace('{count}', String(value))
  }
  const countRef = useCountUp(props.gameCount, formatCount)

  /** 分区切换走同一套交叉淡入淡出：旧面板淡出后再挂载新面板 */
  const [displayedSection, sectionLeaving, panelRef] = useViewPresence(section)

  /** 壁纸图换源后淡入；空 → 图、图 → 替换图都算一次变化 */
  const wallpaperRef = useChangeTween<HTMLImageElement>(props.wallpaperUrl, (el) => playFadeIn(el, 0))

  const riseRef = useEnter<HTMLElement>('rise')

  return (
    <section ref={riseRef} className="settings">
      <header className="settings-head">
        <h1 className="page-title">{t('settings.title')}</h1>
        <p className="settings-sub">{t('settings.subtitle')}</p>
      </header>

      <div className="settings-layout">
        <nav className="settings-nav" aria-label={t('settings.title')}>
          {sections.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={section === item.id ? 'page' : undefined}
              onClick={() => selectSection(item.id)}
            >
              <Icon name={item.icon} size={15} className="settings-nav-icon" />
              <span>{t(item.label)}</span>
            </button>
          ))}
        </nav>

        <div
          ref={panelRef}
          className={`settings-panel${sectionLeaving ? ' is-leaving' : ''}`}
        >
          {displayedSection === 'theme' && (
            <div className="set-group">
              <div className="set-row">
                <div className="set-copy">
                  <h3>{t('settings.theme.title')}</h3>
                  <p>{t('settings.theme.desc')}</p>
                </div>
                <div className="set-control">
                  <Segmented
                    label={t('settings.theme.title')}
                    value={props.theme}
                    options={themeOptions}
                    onChange={(value) => props.onUpdateTheme(value as 'light' | 'dark')}
                  />
                </div>
              </div>

              <div className="set-row">
                <div className="set-copy">
                  <h3>{t('settings.material.title')}</h3>
                  <p>{t('settings.material.desc')}</p>
                </div>
                <div className="set-control">
                  <Segmented
                    label={t('settings.material.title')}
                    value={props.material}
                    options={materialOptions}
                    onChange={(value) => props.onUpdateMaterial(value as 'acrylic' | 'frosted' | 'solid')}
                  />
                </div>
              </div>

              <div className="set-block">
                <div className="set-block-head">
                  <div className="set-copy">
                    <h3>{t('settings.accent.title')}</h3>
                    <p>{t('settings.accent.desc')}</p>
                  </div>
                  <Btn
                    size="sm"
                    variant="ghost"
                    disabled={currentAccent === DEFAULT_ACCENT}
                    onClick={() => props.onUpdateAccent(DEFAULT_ACCENT)}
                  >
                    {t('settings.accent.reset')}
                  </Btn>
                </div>

                <div className="accent-row" role="radiogroup" aria-label={t('settings.accent.title')}>
                  {accentPresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      role="radio"
                      className={`accent-swatch${currentAccent === preset.choice ? ' active' : ''}`}
                      style={swatch(preset)}
                      aria-checked={currentAccent === preset.choice}
                      aria-label={t('settings.accent.use').replace('{name}', presetLabel(preset.id))}
                      onClick={() => props.onUpdateAccent(preset.choice)}
                    >
                      {currentAccent === preset.choice && <Icon name="check" size={14} />}
                    </button>
                  ))}

                  <label className={`accent-custom${isCustom ? ' active' : ''}`}>
                    <input
                      type="color"
                      value={customAccent}
                      aria-label={t('settings.accent.custom')}
                      onChange={(event) => props.onUpdateAccent(event.target.value)}
                    />
                    <span
                      className="accent-custom-dot"
                      style={{ background: customAccent }}
                      aria-hidden="true"
                    />
                    <span>{t('settings.accent.custom')}</span>
                  </label>
                </div>
              </div>

              <div className="set-block">
                <div className="set-copy">
                  <h3>{t('settings.background.title')}</h3>
                  <p>{t('settings.background.desc')}</p>
                </div>

                <div className="set-block-body">
                  <Segmented
                    label={t('settings.background.title')}
                    value={props.background.kind}
                    options={backgroundOptions}
                    onChange={onKind}
                  />

                  <div className="wallpaper">
                    <button
                      type="button"
                      className="wallpaper-preview"
                      aria-label={t('settings.background.pick')}
                      onClick={pickFile}
                    >
                      {hasWallpaper ? (
                        <img
                          ref={wallpaperRef}
                          src={props.wallpaperUrl ?? undefined}
                          alt={t('settings.background.image')}
                        />
                      ) : (
                        <span className="wallpaper-empty">
                          <Icon name="photo" size={18} />
                          {t('settings.background.empty')}
                        </span>
                      )}
                    </button>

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
                    </div>
                  </div>
                </div>

                {props.background.kind === 'image' && (
                  <div className="wallpaper-tweaks">
                    <label className="set-range">
                      <span>{t('settings.background.dim')}</span>
                      <input
                        type="range"
                        min={0}
                        max={80}
                        step={5}
                        value={props.background.dim}
                        onChange={(event) => setBackground({ dim: Number(event.target.value) })}
                      />
                      <output>{props.background.dim}%</output>
                    </label>
                    <label className="set-range">
                      <span>{t('settings.background.blur')}</span>
                      <input
                        type="range"
                        min={0}
                        max={24}
                        step={2}
                        value={props.background.blur}
                        onChange={(event) => setBackground({ blur: Number(event.target.value) })}
                      />
                      <output>{props.background.blur}px</output>
                    </label>
                  </div>
                )}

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
                    <p>{t('settings.homeCopy.desc')}</p>
                  </div>
                  <Btn size="sm" variant="ghost" disabled={!hasHomeCopy} onClick={props.onResetHomeCopy}>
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

                <p className="home-copy-hint">{t('settings.homeCopy.hint')}</p>
              </div>
            </div>
          )}

          {displayedSection === 'launcher' && (
            <div className="set-group">
              <div className="set-row">
                <div className="set-copy">
                  <h3>{t('settings.language.title')}</h3>
                  <p>{t('settings.language.desc')}</p>
                </div>
                <div className="set-control">
                  <Segmented
                    label={t('settings.language.title')}
                    value={currentLocale()}
                    options={languageOptions}
                    onChange={(value) => setLocaleAndPersist(value as AppLocale)}
                  />
                </div>
              </div>

              <div className="set-row">
                <div className="set-copy">
                  <h3>{t('settings.config.title')}</h3>
                  <p>{t('settings.config.desc')}</p>
                </div>
                <div className="set-path">
                  <span className="mono" title={props.configPath}>
                    {props.configPath || (props.loading ? <SkeletonGroup shapes={['text']} /> : t('common.loading'))}
                  </span>
                  <Btn disabled={!props.desktop} onClick={props.onOpenFolder}>
                    <Icon name="folder" size={13} />
                    {t('settings.config.open')}
                  </Btn>
                </div>
              </div>

              <div className="set-row">
                <div className="set-copy">
                  <h3>{t('settings.logLevel.title')}</h3>
                  <p>{t('settings.logLevel.desc')}</p>
                </div>
                <div className="set-control">
                  <Segmented
                    label={t('settings.logLevel.title')}
                    value={props.logLevel}
                    options={logLevelOptions}
                    onChange={props.onUpdateLogLevel}
                  />
                </div>
              </div>

              <div className="set-block">
                <div className="set-copy">
                  <h3>{t('settings.keys.title')}</h3>
                  <p>{t('settings.keys.desc')}</p>
                </div>
                <div className="set-keys">
                  <span>
                    <kbd className="kbd">↑</kbd>
                    <kbd className="kbd">↓</kbd> {t('settings.keys.navigate')}
                  </span>
                  <span>
                    <kbd className="kbd">Enter</kbd> {t('settings.keys.launch')}
                  </span>
                  <span>
                    <kbd className="kbd">F2</kbd> {t('settings.keys.edit')}
                  </span>
                </div>
              </div>
            </div>
          )}

          {displayedSection === 'games' && (
            <div className="set-group">
              <div className="set-row">
                <div className="set-copy">
                  <h3>{t('settings.library.title')}</h3>
                  <p>{t('settings.library.desc')}</p>
                </div>
                <div className="set-control set-actions">
                  {props.loading ? (
                    <SkeletonGroup shapes={['text']} />
                  ) : (
                    <span ref={countRef} className="set-count">
                      {formatCount(props.gameCount)}
                    </span>
                  )}
                  <Btn disabled={props.scanning || !props.desktop} onClick={props.onScan}>
                    <Icon
                      name={props.scanning ? 'radar-2' : 'refresh'}
                      size={13}
                      className={props.scanning ? 'icon-spin' : undefined}
                    />
                    {props.scanning ? t('settings.library.scanning') : t('settings.library.scan')}
                  </Btn>
                </div>
              </div>

              <div className="set-row">
                <div className="set-copy">
                  <h3>{t('settings.library.autoScan')}</h3>
                  <p>{t('settings.library.autoScanDesc')}</p>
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

          {displayedSection === 'about' && (
            <div className="set-group">
              <div className="set-block">
                <div className="about-head">
                  <span className="about-star" aria-hidden="true" />
                  <div className="set-copy">
                    <h3>{t('settings.about.name')}</h3>
                    <p>{t('settings.about.hint')}</p>
                  </div>
                </div>
              </div>

              <div className="set-row">
                <div className="set-copy">
                  <h3>{t('settings.version.title')}</h3>
                  <p>{t('settings.version.desc')}</p>
                </div>
                <div className="set-version">
                  <span className="set-version-num">{appVersion}</span>
                  <span className="set-version-meta">{commitLabel}</span>
                  {appDirty && (
                    <span className="set-version-flag" title={t('settings.version.dirty')}>
                      {t('settings.version.dirty')}
                    </span>
                  )}
                </div>
              </div>

              <div className="set-row">
                <div className="set-copy">
                  <h3>{t('settings.about.build')}</h3>
                </div>
                <div className="set-control about-value">{buildTime}</div>
              </div>

              <div className="set-row">
                <div className="set-copy">
                  <h3>{t('settings.about.stack')}</h3>
                </div>
                <div className="set-control about-value">{t('settings.about.stackValue')}</div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
