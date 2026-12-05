<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import Icon from './Icon.vue'
import type { MenuItem } from './menu'

/**
 * 上下文菜单：给应用卡片用（右键 / 更多按钮）。
 * 定位到鼠标处，越界时回收到窗口内；点外部、Esc、窗口尺寸变化都关闭。
 */
const props = defineProps<{ x: number; y: number; items: MenuItem[] }>()
const emit = defineEmits<{ select: [id: string]; close: [] }>()

const el = ref<HTMLElement | null>(null)
const left = ref(props.x)
const top = ref(props.y)

function close() {
  emit('close')
}

function onDocPointerDown(event: MouseEvent) {
  if (!el.value?.contains(event.target as Node)) close()
}

function focusItem(offset: number) {
  const nodes = el.value?.querySelectorAll<HTMLElement>('.menu-item:not([disabled])')
  if (!nodes || nodes.length === 0) return
  const current = Array.from(nodes).indexOf(document.activeElement as HTMLElement)
  const next = (current + offset + nodes.length) % nodes.length
  nodes[next].focus()
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
    return
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    focusItem(1)
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    focusItem(-1)
  }
}

onMounted(async () => {
  document.addEventListener('mousedown', onDocPointerDown, true)
  window.addEventListener('resize', close)
  window.addEventListener('blur', close)
  await nextTick()

  const rect = el.value?.getBoundingClientRect()
  if (rect) {
    left.value = Math.max(8, Math.min(props.x, window.innerWidth - rect.width - 8))
    top.value = Math.max(8, Math.min(props.y, window.innerHeight - rect.height - 8))
  }
  el.value?.focus()
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocPointerDown, true)
  window.removeEventListener('resize', close)
  window.removeEventListener('blur', close)
})
</script>

<template>
  <Teleport to="body">
    <div
      ref="el"
      class="menu"
      role="menu"
      tabindex="-1"
      :style="{ left: `${left}px`, top: `${top}px` }"
      @keydown="onKeydown"
    >
      <template v-for="item in items" :key="item.id">
        <div v-if="item.separatorBefore" class="menu-sep" />
        <button
          type="button"
          class="menu-item"
          :class="{ danger: item.danger }"
          role="menuitem"
          :disabled="item.disabled"
          @click="emit('select', item.id)"
        >
          <Icon v-if="item.icon" :name="item.icon" :size="14" />
          <span>{{ item.label }}</span>
        </button>
      </template>
    </div>
  </Teleport>
</template>
