import { useLayoutEffect, useMemo, useRef } from 'react'
import { useLocale } from '../../i18n/react'
import { playEnter, playFadeIn, useChangeTween, useCountUp } from '../../motion'
import { persistLocale, SUPPORTED_LOCALES, currentLocale, translate } from '../../i18n'
import type { AppLocale } from '../../i18n'
import Btn from '../../components/ui/Btn'
import Icon from '../../components/ui/Icon'
import Input from '../../components/ui/Input'
import Segmented from '../../components/ui/Segmented'
import Switch from '../../components/ui/Switch'
import LogView from './LogView'
import PluginsView from './PluginsView'
import {
  ACCENT_PRESETS,
  DEFAULT_ACCENT,
  defaultAccentColor,
  readableInk,
  type AccentPreset,
} from '../../theme'
import type { BackgroundSettings } from '../../wallpaper'
import { HOME_TAGLINE_MAX, HOME_TITLE_MAX } from '../../home-copy'
import './SettingsView.css'

interface SettingsViewProps {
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
  scanOnStart: boolean
  /** 日志落盘阈值：'debug' / 'info' / 'warn' / 'error' */
  logLevel: string
  /** 首次拉取未结束：数量与配置路径显示骨架 */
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

export type SettingsSection = 'theme' | 'launcher' | 'games' | 'plugins' | 'logs' | 'about'

const SECTION_KEY = 'meetstar.settings.section'

const sections: { id: SettingsSection; icon: string; label: string }[] = [
  { id: 'theme', icon: 'palette', label: 'settings.nav.theme' },
  { id: 'launcher', icon: 'rocket', label: 'settings.nav.launcher' },
  { id: 'games', icon: 'device-gamepad-2', label: 'settings.nav.games' },
  { id: 'plugins', icon: 'puzzle', label: 'plugins.title' },
  { id: 'logs', icon: 'file-text', label: 'logView.title' },
  { id: 'about', icon: 'info-circle', label: 'settings.nav.about' },
]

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

export default function SettingsView(props: SettingsViewProps) {
  const { t, locale } = useLocale()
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
  ] as const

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

  function setLocaleAndPersist(value: AppLocale) {
    persistLocale(value)
    window.location.reload()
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

  const navRef = useRef<HTMLElement>(null)
  const indicatorRef = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const nav = navRef.current
    const indicator = indicatorRef.current
    const activeButton = nav?.querySelector<HTMLButtonElement>('button[aria-current="page"]')
    if (!nav || !indicator || !activeButton) return

    const positionIndicator = () => {
      indicator.style.transform = `translateY(${activeButton.offsetTop}px)`
      indicator.style.height = `${activeButton.offsetHeight}px`
    }

    positionIndicator()
    if (!indicator.dataset.ready) {
      // 首次显示时先定位，之后的分区切换才播放过渡。
      void indicator.offsetHeight
      indicator.dataset.ready = 'true'
    }

    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(positionIndicator)
    observer.observe(nav)
    for (const button of nav.querySelectorAll('button')) observer.observe(button)
    return () => observer.disconnect()
  }, [section])

  const panelRef = useChangeTween<HTMLDivElement>(section, (el) => playEnter(el, 'page'))
  const previousSection = useRef(section)
  useLayoutEffect(() => {
    if (previousSection.current === section) return
    previousSection.current = section
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [section, scrollRef])

  /** 壁纸图换源后淡入；空 → 图、图 → 替换图都算一次变化 */
  const wallpaperRef = useChangeTween<HTMLImageElement>(props.wallpaperUrl, (el) =>
    playFadeIn(el, 0),
  )

  const sectionLabel = sections.find(({ id }) => id === section)?.label ?? 'settings.title'
  const widePanel = section === 'plugins' || section === 'logs'

  return (
    <section className="settings" lang={locale}>
      <header className="settings-head">
        <h1 className="page-title">{t('settings.title')}</h1>
      </header>

      <div className="settings-layout">
        <nav className="settings-nav" aria-label={t('settings.title')} ref={navRef}>
          <span className="settings-nav-indicator" aria-hidden="true" ref={indicatorRef} />
          {sections.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-controls="settings-panel"
              aria-current={section === item.id ? 'page' : undefined}
              onClick={() => selectSection(item.id)}
            >
              <Icon name={item.icon} size={15} className="settings-nav-icon" />
              <span>{t(item.label)}</span>
            </button>
          ))}
        </nav>

        <div className="settings-content" ref={scrollRef} id="settings-panel">
          <div
            ref={panelRef}
            className={`settings-panel${widePanel ? ' settings-panel-wide' : ''}`}
          >
            {!widePanel && <h2 className="settings-section-title">{t(sectionLabel)}</h2>}
            {section === 'theme' && (
              <div className="set-group">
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
                          onClick={() => props.onUpdateTheme(value)}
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
                          onClick={() => props.onUpdateMaterial(value)}
                        >
                          <span className="sample-material" aria-hidden="true" />
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="set-block">
                  <div className="set-block-head">
                    <div className="set-copy">
                      <h3>{t('settings.accent.title')}</h3>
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

                  <div
                    className="accent-row"
                    role="radiogroup"
                    aria-label={t('settings.accent.title')}
                  >
                    {accentPresets.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        role="radio"
                        className={`accent-swatch${currentAccent === preset.choice ? ' active' : ''}`}
                        style={swatch(preset)}
                        aria-checked={currentAccent === preset.choice}
                        aria-label={t('settings.accent.use').replace(
                          '{name}',
                          presetLabel(preset.id),
                        )}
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
                      {props.background.kind === 'none' && (
                        <div className="wallpaper-tweaks">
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
                          <label className="set-range">
                            <span>{t('settings.background.opacity')}</span>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              step={5}
                              value={props.background.opacity}
                              onChange={(event) =>
                                setBackground({ opacity: Number(event.target.value) })
                              }
                            />
                            <output>{props.background.opacity}%</output>
                          </label>
                        </div>
                      )}

                      {props.background.kind === 'grid' && (
                        <div className="wallpaper-tweaks">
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
                          {/* 网格档的 opacity 只控制底色浓度，游戏图裁切走固定遮罩，标签不随开关切换 */}
                          <label className="set-range">
                            <span>{t('settings.background.opacity')}</span>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              step={5}
                              value={props.background.opacity}
                              onChange={(event) =>
                                setBackground({ opacity: Number(event.target.value) })
                              }
                            />
                            <output>{props.background.opacity}%</output>
                          </label>
                        </div>
                      )}

                      {props.background.kind === 'image' && hasWallpaper && (
                        <div className="wallpaper-tweaks">
                          <label className="set-range">
                            <span>{t('settings.background.dim')}</span>
                            <input
                              type="range"
                              min={0}
                              max={80}
                              step={5}
                              value={props.background.dim}
                              onChange={(event) =>
                                setBackground({ dim: Number(event.target.value) })
                              }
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
                              onChange={(event) =>
                                setBackground({ blur: Number(event.target.value) })
                              }
                            />
                            <output>{props.background.blur}px</output>
                          </label>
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
            )}

            {section === 'launcher' && (
              <div className="set-group">
                <div className="set-row">
                  <div className="set-copy">
                    <h3>{t('settings.language.title')}</h3>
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
                  </div>
                  <div className="set-path">
                    <span className="mono" title={props.configPath}>
                      {props.configPath || '—'}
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

            {section === 'logs' && <LogView />}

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
    <div className="settings-card about-page">
      <section className="about-card" aria-labelledby="about-product-name">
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
            </div>
            <p>{t('settings.about.description')}</p>
          </div>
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

      <section className="about-card" aria-labelledby="about-technology">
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
