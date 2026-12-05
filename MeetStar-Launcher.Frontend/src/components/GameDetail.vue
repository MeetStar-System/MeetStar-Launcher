<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Btn from './ui/Btn.vue'
import Icon from './ui/Icon.vue'
import Tooltip from './ui/Tooltip.vue'
import { absoluteTime, fileName, parentDir, relativeTime } from '../format'
import type { LauncherApp } from '../types'

const { t } = useI18n()

const props = defineProps<{
  app: LauncherApp
  launching: string | null
  /** 本应用的启动时刻，倒序 */
  history: number[]
  /** 其它游戏，按最近启动排序 */
  recent: { app: LauncherApp; at: number }[]
}>()

const emit = defineEmits<{
  launch: []
  edit: []
  menu: [x: number, y: number]
  select: [name: string]
}>()

const busy = computed(() => props.launching === props.app.name)
const initial = computed(() => props.app.name.trim().charAt(0).toUpperCase() || '?')
const exeName = computed(() => fileName(props.app.executablePath))
const directory = computed(() => parentDir(props.app.executablePath))
const lastAt = computed(() => props.history[0] ?? null)

function onMore(event: MouseEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  emit('menu', rect.right - 168, rect.bottom + 4)
}
</script>

<template>
  <article class="detail rise">
    <header class="hero" @contextmenu.prevent="emit('menu', $event.clientX, $event.clientY)">
      <span class="hero-emblem">
        <img v-if="app.iconPath" :src="app.iconPath" alt="" />
        <template v-else>{{ initial }}</template>
      </span>

      <div class="hero-body">
        <div class="hero-kicker">
          <template v-if="lastAt">
            {{ t('detail.lastLaunch') }}
            <b>{{ relativeTime(lastAt) }}</b>
          </template>
          <template v-else>{{ t('detail.neverLaunched') }}</template>
        </div>

        <h1 class="hero-title">{{ app.name }}</h1>

        <div class="hero-sub">
          <span class="mono">{{ exeName }}</span>
          <span v-if="directory" class="dot" />
          <span v-if="directory">{{ directory }}</span>
        </div>
      </div>

      <div class="hero-actions">
        <Btn variant="primary" size="lg" :disabled="launching !== null" @click="emit('launch')">
          <span v-if="busy" class="btn-spinner" aria-hidden="true" />
          <Icon v-else name="player-play-filled" :size="12" />
          {{ busy ? t('detail.launching') : t('detail.play') }}
        </Btn>

        <Tooltip :content="t('detail.edit')" side="bottom">
          <button
            type="button"
            class="icon-btn"
            :aria-label="t('detail.edit')"
            @click="emit('edit')"
          >
            <Icon name="pencil" :size="15" />
          </button>
        </Tooltip>

        <Tooltip :content="t('detail.more')" side="bottom">
          <button
            type="button"
            class="icon-btn"
            :aria-label="t('detail.moreActions')"
            @click="onMore"
          >
            <Icon name="dots" :size="15" />
          </button>
        </Tooltip>
      </div>
    </header>

    <section class="block">
      <div class="block-head">
        <h2 class="block-title">{{ t('detail.launchConfig') }}</h2>
        <span class="spacer" />
        <span class="block-note">{{ exeName }}</span>
      </div>

      <dl class="kv">
        <dt>{{ t('detail.executable') }}</dt>
        <dd>{{ app.executablePath }}</dd>

        <dt>{{ t('detail.arguments') }}</dt>
        <dd v-if="app.arguments">{{ app.arguments }}</dd>
        <dd v-else class="muted">{{ t('detail.notSet') }}</dd>

        <dt>{{ t('detail.workingDirectory') }}</dt>
        <dd v-if="app.workingDirectory">{{ app.workingDirectory }}</dd>
        <dd v-else class="muted">{{ t('detail.defaultWorkdir') }}</dd>
      </dl>
    </section>

    <section v-if="history.length" class="block">
      <div class="block-head">
        <h2 class="block-title">{{ t('detail.history') }}</h2>
        <span class="spacer" />
        <span class="block-note">{{
          t('detail.times', { count: history.length }, history.length)
        }}</span>
      </div>

      <ul class="history">
        <li v-for="at in history.slice(0, 5)" :key="at">
          <span class="mono">{{ absoluteTime(at) }}</span>
          <span class="history-rel">{{ relativeTime(at) }}</span>
        </li>
      </ul>
    </section>

    <section v-if="recent.length" class="block">
      <div class="block-head">
        <h2 class="block-title">{{ t('detail.recent') }}</h2>
      </div>

      <div class="recent">
        <button
          v-for="item in recent"
          :key="item.app.name"
          type="button"
          class="recent-item"
          @click="emit('select', item.app.name)"
        >
          <span class="recent-emblem">
            <img v-if="item.app.iconPath" :src="item.app.iconPath" alt="" />
            <template v-else>{{ item.app.name.trim().charAt(0).toUpperCase() }}</template>
          </span>
          <span class="recent-body">
            <span class="recent-name">{{ item.app.name }}</span>
            <span class="recent-time">{{ relativeTime(item.at) }}</span>
          </span>
        </button>
      </div>
    </section>
  </article>
</template>

<style scoped>
.btn-spinner {
  width: 12px;
  height: 12px;
  flex: none;
  border-radius: 50%;
  border: 1.5px solid color-mix(in srgb, var(--accent-ink) 30%, transparent);
  border-top-color: var(--accent-ink);
  animation: btn-spin 700ms linear infinite;
}

@keyframes btn-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
