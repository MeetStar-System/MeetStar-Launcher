<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { cravatarUrl } from '../../avatar'

/**
 * 账户头像：优先 Cravatar 图片，取不到时回退到首字母，再没有就渲染默认插槽（未登录的图标）。
 *
 * 三方源随时可能失败（离线、被墙、邮箱没注册头像），所以「图片」「首字」「插槽」三级都要能独立成立：
 * 图片挂了不许留空框，也不许把浏览器的破图图标露出来。
 */
const props = withDefaults(
  defineProps<{
    /** 账户邮箱；为空时不发请求，直接走回退 */
    email?: string | null
    /** 图片不可用时的首字母；为空则用默认插槽 */
    letter?: string
    /** 直径（CSS 像素） */
    size?: number
    /** 账户模块不可用等情况下压暗 */
    muted?: boolean
  }>(),
  { email: null, letter: '', size: 20, muted: false },
)

const broken = ref(false)

/** 换账户（或退出登录）要重新给图片一次机会，否则上一张的失败会一直压着 */
watch(
  () => props.email,
  () => {
    broken.value = false
  },
)

/**
 * 请求尺寸按设备像素乘一次：20px 的头像在 150% 缩放的屏幕上用原尺寸请求会糊。
 * Cravatar 的 s 上限 2048，由 cravatarUrl 夹取。
 */
const url = computed(() => {
  if (broken.value) return null
  const density = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
  return cravatarUrl(props.email, props.size * density)
})

const fontSize = computed(() => `${Math.max(9, Math.round(props.size * 0.46))}px`)
</script>

<template>
  <span
    class="avatar"
    :class="{ muted }"
    :style="{ width: `${size}px`, height: `${size}px`, fontSize }"
  >
    <img v-if="url" :src="url" alt="" decoding="async" @error="broken = true" />
    <template v-else-if="letter">{{ letter }}</template>
    <slot v-else />
  </span>
</template>

<style scoped>
.avatar {
  flex: none;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 50%;
  font-weight: 600;
  background: var(--accent-soft);
  color: var(--accent-text);
  border: 1px solid color-mix(in srgb, var(--accent) 35%, transparent);
}

.avatar.muted {
  color: var(--ink-3);
  background: var(--face-active);
  border-color: var(--line);
}

/* 图片本身是方图，圆形由外框裁出来；width/height 100% 避免非正方形时变形 */
.avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
</style>
