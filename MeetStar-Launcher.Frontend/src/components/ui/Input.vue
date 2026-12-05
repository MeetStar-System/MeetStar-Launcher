<script setup lang="ts">
/**
 * 单行文本输入：v-model 双向绑定，校验态通过 invalid 传入。
 * 结构相关的属性（id、autocomplete、aria-describedby）走透传落到 input。
 */
const model = defineModel<string>({ default: '' })

withDefaults(
  defineProps<{
    type?: string
    placeholder?: string
    invalid?: boolean
    ariaLabel?: string
    autofocus?: boolean
  }>(),
  { type: 'text', placeholder: '', ariaLabel: undefined, invalid: false, autofocus: false },
)
</script>

<template>
  <input
    v-model="model"
    class="input"
    :type="type"
    :placeholder="placeholder"
    :aria-invalid="invalid || undefined"
    :aria-label="ariaLabel"
    :autofocus="autofocus"
  />
</template>
