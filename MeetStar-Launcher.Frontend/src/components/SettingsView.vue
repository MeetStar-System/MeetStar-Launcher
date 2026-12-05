<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import Btn from './ui/Btn.vue'
import Icon from './ui/Icon.vue'
import Input from './ui/Input.vue'
import Segmented from './ui/Segmented.vue'
import Switch from './ui/Switch.vue'
import { SUPPORTED_LOCALES, currentLocale, setLocale, type AppLocale } from '../i18n'
import {
  ACCENT_PRESETS,
  DEFAULT_ACCENT,
  defaultAccentColor,
  readableInk,
  type AccentPreset,
} from '../theme'
import type { BackgroundSettings } from '../wallpaper'
import { HOME_TAGLINE_MAX, HOME_TITLE_MAX } from '../home-copy'

const props = defineProps<{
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
}>()

const emit = defineEmits<{
  'update:theme': [value: 'light' | 'dark']
  'update:material': [value: 'acrylic' | 'frosted' | 'solid']
  'update:accent': [value: string]
  'update:background': [value: BackgroundSettings]
  'update:home-title': [value: string]
  'update:home-tagline': [value: string]
  'reset-home-copy': []
  'update:scan-on-start': [value: boolean]
  'open-folder': []
  scan: []
  'background-file': [file: File]
  'remove-background': []
}>()

const { t, locale } = useI18n()

type Section = 'theme' | 'launcher' | 'games' | 'about'

const SECTION_KEY = 'meetstar.settings.section'

const sections: { id: Section; icon: string; label: string }[] = [
  { id: 'theme', icon: 'palette', label: 'settings.nav.theme' },
  { id: 'launcher', icon: 'rocket', label: 'settings.nav.launcher' },
  { id: 'games', icon: 'device-gamepad-2', label: 'settings.nav.games' },
  { id: 'about', icon: 'info-circle', label: 'settings.nav.about' },
]

const section = ref<Section>(readSection())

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

function selectSection(value: Section) {
  section.value = value
  try {
    localStorage.setItem(SECTION_KEY, value)
  } catch {
    // 记不住分区只影响下次打开时的落点
  }
}

// 语言项直接写语言自己的名字：中文用户在英文界面里也找得到「中文」。
const languageOptions = computed(() =>
  SUPPORTED_LOCALES.map((value) => ({
    value,
    label: value === 'zh-CN' ? '中文' : 'English',
  })),
)

const language = computed<AppLocale>(() => currentLocale())

const themeOptions = computed(() => [
  { value: 'light', label: t('settings.theme.light') },
  { value: 'dark', label: t('settings.theme.dark') },
])

const materialOptions = computed(() => [
  { value: 'acrylic', label: t('settings.material.acrylic') },
  { value: 'frosted', label: t('settings.material.frosted') },
  { value: 'solid', label: t('settings.material.solid') },
])

const accentPresets: readonly AccentPreset[] = ACCENT_PRESETS

const currentAccent = computed(() =>
  props.accent === DEFAULT_ACCENT ? DEFAULT_ACCENT : props.accent.toLowerCase(),
)

const customAccent = computed(() =>
  currentAccent.value !== DEFAULT_ACCENT ? currentAccent.value : defaultAccentColor(props.theme),
)

const isCustom = computed(
  () =>
    currentAccent.value !== DEFAULT_ACCENT &&
    !accentPresets.some((preset) => preset.choice === currentAccent.value),
)

/** 默认色在深色档比亮色档亮一档，色板要跟着显示实际值。 */
function swatch(preset: AccentPreset) {
  const color = preset.choice === DEFAULT_ACCENT ? defaultAccentColor(props.theme) : preset.value
  return { background: color, color: readableInk(color) }
}

function presetLabel(id: string) {
  return t(`settings.accent.presets.${id}`)
}

function onCustomColor(event: Event) {
  emit('update:accent', (event.target as HTMLInputElement).value)
}

const backgroundOptions = computed(() => [
  { value: 'grid', label: t('settings.background.grid') },
  { value: 'image', label: t('settings.background.image') },
])

const fileInput = ref<HTMLInputElement | null>(null)

const hasWallpaper = computed(() => props.background.kind === 'image' && !!props.wallpaperUrl)

const hasHomeCopy = computed(() => !!props.homeTitle || !!props.homeTagline)

function setBackground(patch: Partial<BackgroundSettings>) {
  emit('update:background', { ...props.background, ...patch })
}

function onKind(value: string) {
  const kind = value === 'image' ? 'image' : 'grid'
  setBackground({ kind })
  if (kind === 'image' && !props.wallpaperUrl) pickFile()
}

function pickFile() {
  fileInput.value?.click()
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) emit('background-file', file)
  input.value = ''
}

function onDim(event: Event) {
  setBackground({ dim: Number((event.target as HTMLInputElement).value) })
}

function onBlur(event: Event) {
  setBackground({ blur: Number((event.target as HTMLInputElement).value) })
}

// 版本信息打包时由 vite define 注入（见 vite.config.ts 与 scripts/version.ps1）；
// 运行时读不到 Git，所以构建后再改代码不会改变这里显示的值。
const appVersion = `v${__APP_VERSION__}`
const appCommit = __APP_COMMIT__
const appCommitDate = __APP_COMMIT_DATE__
const appDirty = __APP_DIRTY__
const commitLabel = appCommitDate ? `${appCommit} · ${appCommitDate}` : appCommit

const buildTime = computed(() => {
  try {
    return new Intl.DateTimeFormat(locale.value, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(__APP_BUILD_TIME__))
  } catch {
    return __APP_BUILD_TIME__
  }
})
</script>

<template>
  <section class="settings rise">
    <header class="settings-head">
      <h1 class="page-title">{{ t('settings.title') }}</h1>
      <p class="settings-sub">{{ t('settings.subtitle') }}</p>
    </header>

    <div class="settings-layout">
      <nav class="settings-nav" :aria-label="t('settings.title')">
        <button
          v-for="item in sections"
          :key="item.id"
          type="button"
          :aria-current="section === item.id ? 'page' : undefined"
          @click="selectSection(item.id)"
        >
          <Icon :name="item.icon" :size="15" class="settings-nav-icon" />
          <span>{{ t(item.label) }}</span>
        </button>
      </nav>

      <div class="settings-panel">
        <div v-if="section === 'theme'" class="set-group">
          <div class="set-row">
            <div class="set-copy">
              <h3>{{ t('settings.theme.title') }}</h3>
              <p>{{ t('settings.theme.desc') }}</p>
            </div>
            <div class="set-control">
              <Segmented
                :label="t('settings.theme.title')"
                :model-value="theme"
                :options="themeOptions"
                @update:model-value="emit('update:theme', $event as 'light' | 'dark')"
              />
            </div>
          </div>

          <div class="set-row">
            <div class="set-copy">
              <h3>{{ t('settings.material.title') }}</h3>
              <p>{{ t('settings.material.desc') }}</p>
            </div>
            <div class="set-control">
              <Segmented
                :label="t('settings.material.title')"
                :model-value="material"
                :options="materialOptions"
                @update:model-value="
                  emit('update:material', $event as 'acrylic' | 'frosted' | 'solid')
                "
              />
            </div>
          </div>

          <div class="set-block">
            <div class="set-block-head">
              <div class="set-copy">
                <h3>{{ t('settings.accent.title') }}</h3>
                <p>{{ t('settings.accent.desc') }}</p>
              </div>
              <Btn
                size="sm"
                variant="ghost"
                :disabled="currentAccent === DEFAULT_ACCENT"
                @click="emit('update:accent', DEFAULT_ACCENT)"
              >
                {{ t('settings.accent.reset') }}
              </Btn>
            </div>

            <div class="accent-row" role="radiogroup" :aria-label="t('settings.accent.title')">
              <button
                v-for="preset in accentPresets"
                :key="preset.id"
                type="button"
                role="radio"
                class="accent-swatch"
                :class="{ active: currentAccent === preset.choice }"
                :style="swatch(preset)"
                :aria-checked="currentAccent === preset.choice"
                :aria-label="t('settings.accent.use', { name: presetLabel(preset.id) })"
                @click="emit('update:accent', preset.choice)"
              >
                <Icon v-if="currentAccent === preset.choice" name="check" :size="14" />
              </button>

              <label class="accent-custom" :class="{ active: isCustom }">
                <input
                  type="color"
                  :value="customAccent"
                  :aria-label="t('settings.accent.custom')"
                  @input="onCustomColor"
                />
                <span
                  class="accent-custom-dot"
                  :style="{ background: customAccent }"
                  aria-hidden="true"
                />
                <span>{{ t('settings.accent.custom') }}</span>
              </label>
            </div>
          </div>

          <div class="set-block">
            <div class="set-copy">
              <h3>{{ t('settings.background.title') }}</h3>
              <p>{{ t('settings.background.desc') }}</p>
            </div>

            <div class="set-block-body">
              <Segmented
                :label="t('settings.background.title')"
                :model-value="background.kind"
                :options="backgroundOptions"
                @update:model-value="onKind"
              />

              <div class="wallpaper">
                <button
                  type="button"
                  class="wallpaper-preview"
                  :aria-label="t('settings.background.pick')"
                  @click="pickFile"
                >
                  <img
                    v-if="hasWallpaper"
                    :src="wallpaperUrl ?? undefined"
                    :alt="t('settings.background.image')"
                  />
                  <span v-else class="wallpaper-empty">
                    <Icon name="photo" :size="18" />
                    {{ t('settings.background.empty') }}
                  </span>
                </button>

                <div class="wallpaper-side">
                  <div class="wallpaper-actions">
                    <Btn size="sm" @click="pickFile">
                      <Icon name="photo" :size="13" />
                      {{
                        hasWallpaper
                          ? t('settings.background.replace')
                          : t('settings.background.pick')
                      }}
                    </Btn>
                    <Btn
                      v-if="hasWallpaper"
                      size="sm"
                      variant="ghost"
                      @click="emit('remove-background')"
                    >
                      {{ t('settings.background.remove') }}
                    </Btn>
                  </div>
                  <p class="wallpaper-hint">{{ t('settings.background.hint') }}</p>
                </div>
              </div>
            </div>

            <div v-if="background.kind === 'image'" class="wallpaper-tweaks">
              <label class="set-range">
                <span>{{ t('settings.background.dim') }}</span>
                <input
                  type="range"
                  min="0"
                  max="80"
                  step="5"
                  :value="background.dim"
                  @input="onDim"
                />
                <output>{{ background.dim }}%</output>
              </label>
              <label class="set-range">
                <span>{{ t('settings.background.blur') }}</span>
                <input
                  type="range"
                  min="0"
                  max="24"
                  step="2"
                  :value="background.blur"
                  @input="onBlur"
                />
                <output>{{ background.blur }}px</output>
              </label>
            </div>

            <input ref="fileInput" type="file" accept="image/*" hidden @change="onFileChange" />
          </div>

          <div class="set-block">
            <div class="set-block-head">
              <div class="set-copy">
                <h3>{{ t('settings.homeCopy.title') }}</h3>
                <p>{{ t('settings.homeCopy.desc') }}</p>
              </div>
              <Btn
                size="sm"
                variant="ghost"
                :disabled="!hasHomeCopy"
                @click="emit('reset-home-copy')"
              >
                {{ t('settings.homeCopy.reset') }}
              </Btn>
            </div>

            <div class="home-copy-fields">
              <label class="home-copy-field">
                <span>{{ t('settings.homeCopy.titleLabel') }}</span>
                <Input
                  :model-value="homeTitle"
                  :maxlength="HOME_TITLE_MAX"
                  :placeholder="t('home.title')"
                  :aria-label="t('settings.homeCopy.titleLabel')"
                  @update:model-value="emit('update:home-title', $event)"
                />
              </label>
              <label class="home-copy-field">
                <span>{{ t('settings.homeCopy.taglineLabel') }}</span>
                <Input
                  :model-value="homeTagline"
                  :maxlength="HOME_TAGLINE_MAX"
                  :placeholder="t('home.tagline')"
                  :aria-label="t('settings.homeCopy.taglineLabel')"
                  @update:model-value="emit('update:home-tagline', $event)"
                />
              </label>
            </div>

            <p class="home-copy-hint">{{ t('settings.homeCopy.hint') }}</p>
          </div>
        </div>

        <div v-else-if="section === 'launcher'" class="set-group">
          <div class="set-row">
            <div class="set-copy">
              <h3>{{ t('settings.language.title') }}</h3>
              <p>{{ t('settings.language.desc') }}</p>
            </div>
            <div class="set-control">
              <Segmented
                :label="t('settings.language.title')"
                :model-value="language"
                :options="languageOptions"
                @update:model-value="setLocale($event as AppLocale)"
              />
            </div>
          </div>

          <div class="set-row">
            <div class="set-copy">
              <h3>{{ t('settings.config.title') }}</h3>
              <p>{{ t('settings.config.desc') }}</p>
            </div>
            <div class="set-path">
              <span class="mono" :title="configPath">{{ configPath || t('common.loading') }}</span>
              <Btn :disabled="!desktop" @click="emit('open-folder')">
                <Icon name="folder" :size="13" />
                {{ t('settings.config.open') }}
              </Btn>
            </div>
          </div>

          <div class="set-block">
            <div class="set-copy">
              <h3>{{ t('settings.keys.title') }}</h3>
              <p>{{ t('settings.keys.desc') }}</p>
            </div>
            <div class="set-keys">
              <span>
                <kbd class="kbd">↑</kbd><kbd class="kbd">↓</kbd>
                {{ t('settings.keys.navigate') }}
              </span>
              <span><kbd class="kbd">Enter</kbd> {{ t('settings.keys.launch') }}</span>
              <span><kbd class="kbd">F2</kbd> {{ t('settings.keys.edit') }}</span>
            </div>
          </div>
        </div>

        <div v-else-if="section === 'games'" class="set-group">
          <div class="set-row">
            <div class="set-copy">
              <h3>{{ t('settings.library.title') }}</h3>
              <p>{{ t('settings.library.desc') }}</p>
            </div>
            <div class="set-control set-actions">
              <span class="set-count">
                {{ t('settings.library.count', { count: gameCount }, gameCount) }}
              </span>
              <Btn :disabled="scanning || !desktop" @click="emit('scan')">
                <Icon
                  :name="scanning ? 'radar-2' : 'refresh'"
                  :size="13"
                  :class="{ 'icon-spin': scanning }"
                />
                {{ scanning ? t('settings.library.scanning') : t('settings.library.scan') }}
              </Btn>
            </div>
          </div>

          <div class="set-row">
            <div class="set-copy">
              <h3>{{ t('settings.library.autoScan') }}</h3>
              <p>{{ t('settings.library.autoScanDesc') }}</p>
            </div>
            <div class="set-control">
              <Switch
                :model-value="scanOnStart"
                :label="t('settings.library.autoScan')"
                :disabled="!desktop"
                @update:model-value="emit('update:scan-on-start', $event)"
              />
            </div>
          </div>
        </div>

        <div v-else class="set-group">
          <div class="set-block">
            <div class="about-head">
              <span class="about-star" aria-hidden="true" />
              <div class="set-copy">
                <h3>{{ t('settings.about.name') }}</h3>
                <p>{{ t('settings.about.hint') }}</p>
              </div>
            </div>
          </div>

          <div class="set-row">
            <div class="set-copy">
              <h3>{{ t('settings.version.title') }}</h3>
              <p>{{ t('settings.version.desc') }}</p>
            </div>
            <div class="set-version">
              <span class="set-version-num">{{ appVersion }}</span>
              <span class="set-version-meta">{{ commitLabel }}</span>
              <span v-if="appDirty" class="set-version-flag" :title="t('settings.version.dirty')">
                {{ t('settings.version.dirty') }}
              </span>
            </div>
          </div>

          <div class="set-row">
            <div class="set-copy">
              <h3>{{ t('settings.about.build') }}</h3>
            </div>
            <div class="set-control about-value">{{ buildTime }}</div>
          </div>

          <div class="set-row">
            <div class="set-copy">
              <h3>{{ t('settings.about.stack') }}</h3>
            </div>
            <div class="set-control about-value">{{ t('settings.about.stackValue') }}</div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.settings-head {
  margin-bottom: 18px;
}

.settings-head .page-title {
  margin-bottom: 4px;
}

.settings-sub {
  font-size: var(--fs-meta);
  color: var(--ink-3);
  line-height: 1.6;
}

.settings-layout {
  display: grid;
  grid-template-columns: 164px minmax(0, 1fr);
  gap: 26px;
  align-items: start;
}

.settings-nav {
  position: sticky;
  top: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 5px;
  border: 1px solid var(--line);
  border-radius: var(--r-panel);
  background: var(--pane-fill-strong);
  backdrop-filter: blur(var(--pane-blur)) saturate(var(--pane-sat));
  -webkit-backdrop-filter: blur(var(--pane-blur)) saturate(var(--pane-sat));
}

.settings-nav button {
  display: flex;
  align-items: center;
  gap: 9px;
  height: 34px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--r-control);
  background: transparent;
  color: var(--ink-2);
  font-size: var(--fs-sm);
  font-weight: 600;
  text-align: left;
  transition:
    background var(--dur-fast) var(--ease),
    color var(--dur-fast) var(--ease);
}

.settings-nav button:hover {
  background: var(--face-hover);
  color: var(--ink);
}

.settings-nav button[aria-current='page'] {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.settings-nav-icon {
  flex: none;
}

.settings-panel {
  min-width: 0;
}

.set-group {
  border-bottom: 1px solid var(--line);
}

.set-block {
  padding: 15px 0;
  border-top: 1px solid var(--line);
}

.set-block-head {
  display: flex;
  align-items: flex-start;
  gap: 16px;
}

.set-block-head .set-copy {
  flex: 1;
}

.set-block-body {
  margin-top: 12px;
}

.set-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.set-count {
  font-size: var(--fs-meta);
  color: var(--ink-3);
  white-space: nowrap;
}

.accent-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
}

.accent-swatch {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 1px solid var(--line-strong);
  border-radius: 50%;
  transition:
    transform var(--dur-fast) var(--ease),
    box-shadow var(--dur-fast) var(--ease);
}

.accent-swatch:hover {
  transform: scale(1.08);
}

.accent-swatch.active {
  transform: scale(1.06);
  box-shadow:
    0 0 0 2px var(--pane-solid),
    0 0 0 3px var(--accent);
}

.accent-custom {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 11px 0 8px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--face);
  color: var(--ink-2);
  font-size: var(--fs-meta);
  cursor: pointer;
}

.accent-custom:hover {
  background: var(--face-hover);
  border-color: var(--line-strong);
}

.accent-custom.active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-text);
}

.accent-custom:focus-within {
  outline: 2px solid var(--accent-soft);
  outline-offset: 2px;
}

.accent-custom input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
}

.accent-custom-dot {
  width: 16px;
  height: 16px;
  flex: none;
  border: 1px solid var(--line-strong);
  border-radius: 50%;
}

.wallpaper {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  margin-top: 12px;
}

.wallpaper-preview {
  width: 190px;
  aspect-ratio: 16 / 9;
  flex: none;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--r-card);
  background: var(--face-sunken);
  cursor: pointer;
}

.wallpaper-preview:hover {
  border-color: var(--line-strong);
}

.wallpaper-preview img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.wallpaper-empty {
  display: flex;
  height: 100%;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: var(--ink-3);
  font-size: var(--fs-meta);
  text-align: center;
}

.wallpaper-side {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 8px;
}

.wallpaper-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.wallpaper-hint {
  font-size: var(--fs-meta);
  color: var(--ink-3);
  line-height: 1.6;
}

.wallpaper-tweaks {
  display: grid;
  gap: 10px;
  max-width: 360px;
  margin-top: 12px;
}

.home-copy-fields {
  display: grid;
  gap: 12px;
  max-width: 440px;
  margin-top: 12px;
}

.home-copy-field {
  display: grid;
  gap: 6px;
  color: var(--ink-2);
  font-size: var(--fs-meta);
}

.home-copy-field .input {
  width: 100%;
}

.home-copy-hint {
  margin-top: 9px;
  color: var(--ink-3);
  font-size: var(--fs-meta);
  line-height: 1.6;
}

.set-range {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) 46px;
  align-items: center;
  gap: 10px;
  font-size: var(--fs-meta);
  color: var(--ink-2);
}

.set-range input[type='range'] {
  width: 100%;
  accent-color: var(--accent);
}

.set-range output {
  font-variant-numeric: tabular-nums;
  color: var(--ink-3);
  text-align: right;
}

.set-keys {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 20px;
  margin-top: 10px;
  font-size: var(--fs-meta);
  color: var(--ink-3);
}

.set-keys span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.about-head {
  display: flex;
  align-items: center;
  gap: 14px;
}

.about-star {
  width: 38px;
  height: 38px;
  flex: none;
  color: var(--accent-text);
  background: currentColor;
  -webkit-mask: url('../assets/mark.png') center / contain no-repeat;
  mask: url('../assets/mark.png') center / contain no-repeat;
}

.about-value {
  max-width: 62%;
  font-size: var(--fs-meta);
  color: var(--ink-3);
  overflow-wrap: anywhere;
  text-align: right;
}

@media (max-width: 720px) {
  .settings-layout {
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }

  .settings-nav {
    position: static;
    flex-direction: row;
    flex-wrap: wrap;
  }
}
</style>
