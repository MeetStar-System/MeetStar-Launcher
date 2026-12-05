<script setup lang="ts">
import { computed } from 'vue'
import { Icon as IconifyIcon } from '@iconify/vue'

/**
 * 图标：Tabler 子集（离线注册于 main.ts），走 currentColor，纯 Iconify 渲染。
 * 裸名会自动补 tabler: 前缀；加新图标后跑 `node scripts/gen-icons.mjs` 重新生成子集。
 */
const props = withDefaults(defineProps<{ name: string; size?: number }>(), { size: 16 })

const icon = computed(() => {
  const name = props.name
  if (name.startsWith('tabler:')) return name
  return `tabler:${name}`
})
</script>

<template>
  <IconifyIcon :icon="icon" :width="size" :height="size" aria-hidden="true" />
</template>
