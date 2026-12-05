<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'

/**
 * 提示气泡：替代原生 title（原生提示有 1s 以上延迟、系统黄框、与界面脱节）。
 * 只负责一件事——悬停 360ms 或键盘聚焦时，在目标旁边显示一行说明。
 *
 * 位置用 fixed 计算，不用 CSS 定位，避免被父级的 overflow 裁掉。
 */
const props = withDefaults(
  defineProps<{
    content: string
    side?: 'top' | 'bottom' | 'left' | 'right'
    delay?: number
    disabled?: boolean
  }>(),
  { side: 'top', delay: 360, disabled: false },
)

const anchor = ref<HTMLElement | null>(null)
const bubble = ref<HTMLElement | null>(null)
const visible = ref(false)
const pos = ref({ left: 0, top: 0 })

let timer: number | undefined
const EDGE = 6
const GAP = 6

/** 按 side 算出坐标；放不下就翻到对面，最后统一夹进视口 */
function place() {
  const a = anchor.value?.getBoundingClientRect()
  const t = bubble.value?.getBoundingClientRect()
  if (!a || !t) return

  let side = props.side
  if (side === 'top' && a.top - t.height - GAP < EDGE) side = 'bottom'
  else if (side === 'bottom' && a.bottom + t.height + GAP > window.innerHeight - EDGE) side = 'top'
  else if (side === 'left' && a.left - t.width - GAP < EDGE) side = 'right'
  else if (side === 'right' && a.right + t.width + GAP > window.innerWidth - EDGE) side = 'left'

  let left: number
  let top: number
  if (side === 'top' || side === 'bottom') {
    left = a.left + a.width / 2 - t.width / 2
    top = side === 'top' ? a.top - t.height - GAP : a.bottom + GAP
  } else {
    left = side === 'left' ? a.left - t.width - GAP : a.right + GAP
    top = a.top + a.height / 2 - t.height / 2
  }

  left = Math.min(Math.max(EDGE, left), window.innerWidth - t.width - EDGE)
  top = Math.min(Math.max(EDGE, top), window.innerHeight - t.height - EDGE)
  pos.value = { left, top }
}

function show(immediate: boolean) {
  if (props.disabled || !props.content) return
  window.clearTimeout(timer)
  const run = () => {
    visible.value = true
    void nextTick(place)
  }
  if (immediate) run()
  else timer = window.setTimeout(run, props.delay)
}

function hide() {
  window.clearTimeout(timer)
  visible.value = false
}

/** 气泡显示期间滚动或改窗口尺寸，位置要跟着走，不能停在空中 */
function follow() {
  if (visible.value) place()
}

watch(visible, (open) => {
  if (open) {
    window.addEventListener('scroll', follow, true)
    window.addEventListener('resize', follow)
  } else {
    window.removeEventListener('scroll', follow, true)
    window.removeEventListener('resize', follow)
  }
})

onBeforeUnmount(() => {
  window.clearTimeout(timer)
  window.removeEventListener('scroll', follow, true)
  window.removeEventListener('resize', follow)
})
</script>

<template>
  <span
    ref="anchor"
    class="tip-anchor"
    @mouseenter="show(false)"
    @mouseleave="hide"
    @focusin="show(true)"
    @focusout="hide"
    @click="hide"
  >
    <slot />
  </span>

  <Teleport to="body">
    <div
      v-if="visible"
      ref="bubble"
      class="tooltip"
      role="tooltip"
      :style="{ left: `${pos.left}px`, top: `${pos.top}px` }"
    >
      {{ content }}
    </div>
  </Teleport>
</template>

<style scoped>
.tip-anchor {
  display: inline-flex;
  flex: none;
  min-width: 0;
}
</style>
