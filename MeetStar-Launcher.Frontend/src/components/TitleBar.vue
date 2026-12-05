<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import Avatar from './ui/Avatar.vue'
import Icon from './ui/Icon.vue'
import Tooltip from './ui/Tooltip.vue'
import { isDesktop } from '../api/bridge'
import {
  minimizeWindow,
  toggleMaximizeWindow,
  closeWindow,
  onMaximizeChanged,
} from '../api/windowApi'

defineProps<{
  /** 未登录/模块不可用时的按钮文案；登录后不渲染成文字 */
  accountLabel: string
  /** 悬停提示与无障碍名称，登录后是头像按钮唯一的文字出口 */
  accountTip: string
  accountAvailable: boolean
  accountSignedIn: boolean
  /** 账户邮箱：只用于拼头像哈希，不渲染成文字 */
  accountEmail?: string | null
  accountInitial: string
  accountActive: boolean
  theme: 'light' | 'dark'
}>()
const emit = defineEmits<{ account: []; 'toggle-theme': [] }>()

const { t } = useI18n()
const maximized = ref(false)
const desktop = isDesktop()
let unsubscribe: (() => void) | null = null

onMounted(async () => {
  // 双击拖拽区、系统贴靠都会改最大化状态；订阅后按钮图标与真实状态对齐
  unsubscribe = await onMaximizeChanged((value) => {
    maximized.value = value
  })
})

onBeforeUnmount(() => {
  unsubscribe?.()
})

async function onToggleMaximize() {
  maximized.value = (await toggleMaximizeWindow()) === 'maximized'
}
</script>

<template>
  <!-- data-tauri-drag-region：Tauri 运行时据此把整条 header 当标题栏拖拽区；
       按钮自己有 click 处理，不会被拖拽劫持 -->
  <header class="titlebar" data-tauri-drag-region>
    <div class="brand">
      <span class="brand-mark" aria-hidden="true" />
      <span class="brand-name">MeetStar Launcher</span>
    </div>

    <div class="titlebar-right">
      <Tooltip
        :content="accountAvailable ? accountTip : t('titlebar.accountUnavailable')"
        :disabled="accountActive"
        side="bottom"
      >
        <button
          type="button"
          class="title-account"
          :class="{ 'signed-in': accountSignedIn }"
          :aria-label="accountTip"
          @click="emit('account')"
        >
          <Avatar
            :email="accountEmail"
            :letter="accountInitial"
            :size="20"
            :muted="!accountAvailable"
          >
            <Icon name="user" :size="11" />
          </Avatar>
          <!-- 登录后只留头像：胶囊再宽就要挤掉窗口按钮，头像已经足够指认账户 -->
          <span v-if="!accountSignedIn" class="account-text">{{ accountLabel }}</span>
        </button>
      </Tooltip>

      <Tooltip
        :content="theme === 'light' ? t('titlebar.darkTheme') : t('titlebar.lightTheme')"
        side="bottom"
      >
        <button
          type="button"
          class="title-theme"
          :aria-label="theme === 'light' ? t('titlebar.switchToDark') : t('titlebar.switchToLight')"
          @click="emit('toggle-theme')"
        >
          <Icon :name="theme === 'light' ? 'moon-filled' : 'sun-filled'" :size="13" />
        </button>
      </Tooltip>

      <div v-if="desktop" class="win-controls">
        <button
          type="button"
          class="win-btn"
          :aria-label="t('titlebar.minimize')"
          @click="minimizeWindow()"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M1 5h8" stroke="currentColor" stroke-width="1.1" fill="none" />
          </svg>
        </button>
        <button
          type="button"
          class="win-btn"
          :aria-label="maximized ? t('titlebar.restore') : t('titlebar.maximize')"
          @click="onToggleMaximize"
        >
          <svg v-if="!maximized" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <rect
              x="1.2"
              y="1.2"
              width="7.6"
              height="7.6"
              rx="0.6"
              fill="none"
              stroke="currentColor"
              stroke-width="1.1"
            />
          </svg>
          <svg v-else width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <rect
              x="1.2"
              y="3.2"
              width="5.6"
              height="5.6"
              rx="0.6"
              fill="none"
              stroke="currentColor"
              stroke-width="1.1"
            />
            <path
              d="M3.2 3.2V1.2h5.6v5.6h-2"
              fill="none"
              stroke="currentColor"
              stroke-width="1.1"
            />
          </svg>
        </button>
        <button
          type="button"
          class="win-btn close"
          :aria-label="t('titlebar.close')"
          @click="closeWindow()"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path
              d="M1.4 1.4l7.2 7.2M8.6 1.4L1.4 8.6"
              stroke="currentColor"
              stroke-width="1.1"
              fill="none"
            />
          </svg>
        </button>
      </div>
    </div>
  </header>
</template>

<style scoped>
.title-account {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 26px;
  max-width: 200px;
  padding: 0 8px 0 4px;
  border-radius: 999px;
  color: var(--ink-2);
  transition:
    background var(--dur-fast) var(--ease),
    color var(--dur-fast) var(--ease);
}

.title-account:hover {
  background: var(--face-hover);
  color: var(--ink);
}

.title-account:active {
  background: var(--face-active);
}

/* 只有头像时收成正方形，视觉上是个圆钮，不再是胶囊 */
.title-account.signed-in {
  gap: 0;
  padding: 0 3px;
}

.account-text {
  font-size: var(--fs-sm);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 与账户胶囊同高，圆形；放在账户与窗口控制之间 */
.title-theme {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  margin-left: 4px;
  border-radius: 999px;
  color: var(--ink-2);
  transition:
    background var(--dur-fast) var(--ease),
    color var(--dur-fast) var(--ease);
}

.title-theme:hover {
  background: var(--face-hover);
  color: var(--ink);
}

.title-theme:active {
  background: var(--face-active);
}
</style>
