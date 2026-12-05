<script setup lang="ts">
import { computed } from 'vue'

interface SegmentedOption {
  value: string
  label: string
}

const props = defineProps<{
  modelValue: string
  options: SegmentedOption[]
  label: string
}>()

const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

const index = computed(() =>
  Math.max(
    0,
    props.options.findIndex((option) => option.value === props.modelValue),
  ),
)

/** 滑块位置交给 CSS：只改这两个变量，不重排按钮 */
const trackStyle = computed(() => ({
  '--seg-count': String(props.options.length),
  '--seg-index': String(index.value),
}))
</script>

<template>
  <div class="segmented" role="radiogroup" :aria-label="label" :style="trackStyle">
    <span class="segmented-thumb" aria-hidden="true" />
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      role="radio"
      :aria-checked="option.value === modelValue"
      @click="emit('update:modelValue', option.value)"
    >
      {{ option.label }}
    </button>
  </div>
</template>
