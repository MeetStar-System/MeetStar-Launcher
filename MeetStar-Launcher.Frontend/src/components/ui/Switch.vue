<script setup lang="ts">
/** 开关：role="switch"，不依赖原生 checkbox 的样式，键盘用空格/回车触发 */
const model = defineModel<boolean>({ default: false })

defineProps<{ label: string; disabled?: boolean }>()
</script>

<template>
  <button
    type="button"
    class="switch"
    role="switch"
    :aria-checked="model"
    :aria-label="label"
    :disabled="disabled"
    :style="disabled ? { opacity: 0.45, pointerEvents: 'none' } : undefined"
    @click="model = !model"
  />
</template>
