<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import Btn from './ui/Btn.vue'
import Icon from './ui/Icon.vue'
import { coverFor } from '../game-covers'
import type { LauncherApp } from '../types'

const props = defineProps<{
  apps: LauncherApp[]
  /** 只列已入库的游戏，扫描进度与空态都要能回到这一步 */
  scanning: boolean
  desktop: boolean
}>()

const emit = defineEmits<{
  select: [name: string]
  scan: []
}>()

const { t } = useI18n()

// 封面在构建期就成表，这里一次算好：模板里反复调用 coverFor 每次都会走一遍 slug 正则。
const cards = computed(() =>
  props.apps.map((app) => ({
    app,
    cover: coverFor(app.name),
    initial: app.name.trim().charAt(0).toUpperCase() || '?',
  })),
)
</script>

<template>
  <section class="collection rise">
    <header class="col-head">
      <h1 class="page-title">{{ t('collection.title') }}</h1>
      <span class="col-count">{{
        t('collection.count', { count: apps.length }, apps.length)
      }}</span>
      <Btn class="col-scan" :disabled="scanning || !desktop" @click="emit('scan')">
        <Icon
          :name="scanning ? 'radar-2' : 'refresh'"
          :size="13"
          :class="{ 'icon-spin': scanning }"
        />
        {{ scanning ? t('collection.scanning') : t('collection.scan') }}
      </Btn>
    </header>

    <div v-if="cards.length" class="col-grid">
      <button
        v-for="card in cards"
        :key="card.app.name"
        type="button"
        class="col-card"
        :title="card.app.executablePath"
        @click="emit('select', card.app.name)"
      >
        <span class="col-art">
          <img v-if="card.cover" :src="card.cover" :alt="card.app.name" loading="lazy" />
          <span v-else class="col-fallback">{{ card.initial }}</span>
        </span>
        <span class="col-name">{{ card.app.name }}</span>
      </button>
    </div>

    <p v-else class="col-empty">{{ t('collection.empty') }}</p>
  </section>
</template>

<style scoped>
.collection {
  padding-bottom: 12px;
}

.col-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 20px;
}

.col-head .page-title {
  margin-bottom: 0;
}

.col-count {
  font-size: var(--fs-sm);
  color: var(--ink-3);
}

.col-scan {
  margin-left: auto;
}

.col-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 22px 16px;
}

/* 卡片只有封面与标题：封面统一 2:3，标题在下方，悬停时整张抬起一点 */
.col-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0;
  border: 0;
  background: none;
  text-align: left;
  cursor: pointer;
}

.col-art {
  position: relative;
  display: block;
  aspect-ratio: 2 / 3;
  overflow: hidden;
  border-radius: 12px;
  background: var(--face-sunken);
  box-shadow: 0 1px 2px rgb(16 22 32 / 8%);
  transition:
    transform var(--dur-fast) var(--ease),
    box-shadow var(--dur-fast) var(--ease);
}

.col-art img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.col-fallback {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-size: 34px;
  font-weight: 600;
  color: var(--ink-3);
}

.col-card:hover .col-art {
  transform: translateY(-2px);
  box-shadow: 0 8px 18px rgb(16 22 32 / 14%);
}

.col-card:focus-visible {
  outline: none;
}

.col-card:focus-visible .col-art {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.col-name {
  font-size: var(--fs-sm);
  line-height: 1.35;
  color: var(--ink-2);
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.col-empty {
  margin-top: 40px;
  font-size: var(--fs-sm);
  color: var(--ink-3);
}
</style>
