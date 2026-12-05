<script setup lang="ts">
import { computed } from 'vue'

/**
 * 按钮：样式全部来自 ui.css 的 .btn，这里只负责把 variant/size 映射成类名。
 * 其余属性（title、@click、disabled）原样落到 <button> 上。
 */
const props = withDefaults(
  defineProps<{
    variant?: 'default' | 'primary' | 'ghost' | 'danger'
    size?: 'sm' | 'md' | 'lg'
    type?: 'button' | 'submit'
  }>(),
  { variant: 'default', size: 'md', type: 'button' },
)

const classes = computed(() => [
  props.variant === 'default' ? '' : `btn-${props.variant}`,
  props.size === 'md' ? '' : `btn-${props.size}`,
])
</script>

<template>
  <button :type="type" class="btn" :class="classes">
    <slot />
  </button>
</template>
