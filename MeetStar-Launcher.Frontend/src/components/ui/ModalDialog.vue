<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from './Icon.vue'

/**
 * 对话框：遮罩 + 居中面板，内容区独立滚动，动作栏固定。
 * 自己实现焦点陷阱、Esc 关闭与焦点归还，不依赖任何组件库。
 */
const { t } = useI18n()
const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    width?: number
    closeOnScrim?: boolean
  }>(),
  { closeOnScrim: true, width: 0 },
)

const emit = defineEmits<{ close: [] }>()

const panel = ref<HTMLElement | null>(null)
let lastFocused: HTMLElement | null = null

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

function requestClose() {
  emit('close')
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    requestClose()
    return
  }
  if (event.key !== 'Tab' || !panel.value) return

  const nodes = Array.from(panel.value.querySelectorAll<HTMLElement>(FOCUSABLE))
  if (nodes.length === 0) return

  const first = nodes[0]
  const last = nodes[nodes.length - 1]
  if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  }
}

watch(
  () => props.open,
  async (open) => {
    if (open) {
      lastFocused = document.activeElement as HTMLElement | null
      document.addEventListener('keydown', onKeydown, true)
      await nextTick()
      const target = panel.value?.querySelector<HTMLElement>('[data-autofocus], input, button')
      target?.focus()
      return
    }
    document.removeEventListener('keydown', onKeydown, true)
    lastFocused?.focus?.()
  },
  { immediate: true },
)

onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown, true))
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="scrim" @mousedown.self="closeOnScrim && requestClose()">
      <div
        ref="panel"
        class="dialog"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        :style="width ? { width: `${width}px` } : undefined"
      >
        <header class="dialog-head">
          <h2>{{ title }}</h2>
          <button
            class="icon-btn"
            type="button"
            :aria-label="t('common.close')"
            @click="requestClose"
          >
            <Icon name="x" :size="15" />
          </button>
        </header>

        <div class="dialog-body">
          <slot />
        </div>

        <footer v-if="$slots.footer" class="dialog-foot">
          <slot name="footer" />
        </footer>
      </div>
    </div>
  </Teleport>
</template>
