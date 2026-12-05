<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from './ui/Icon.vue'

const { t } = useI18n()

/* 侧栏只承载三个固定入口；游戏从游戏库网格进入详情，不再各占一行 */
const props = defineProps<{
  /** 首页处于激活态：没有选中任何游戏且停在资料库视图 */
  homeActive: boolean
  /** 游戏库处于激活态：网格本身与游戏详情都算这一支 */
  collectionActive: boolean
  /** 设置视图处于激活态：侧栏里的设置行也会吃到滑动胶囊 */
  settingsActive: boolean
}>()

const emit = defineEmits<{
  home: []
  collection: []
  settings: []
}>()

/* ── 激活态：三个来源收口成一个 key，胶囊、行样式与焦点都只读它 ── */
const HOME_KEY = 'home'
const COLLECTION_KEY = 'collection'
const SETTINGS_KEY = 'settings'

const activeKey = computed(() => {
  if (props.settingsActive) return SETTINGS_KEY
  if (props.collectionActive) return COLLECTION_KEY
  if (props.homeActive) return HOME_KEY
  return null
})

/* ── 侧栏状态：默认收缩成图标轨道；记忆用 v2 键 ── */
const SIDEBAR_KEY = 'meetstar.sidebar.v2'
const WIDTH_MIN = 208
const WIDTH_MAX = 380
const WIDTH_DEFAULT = 264
const WIDTH_COLLAPSED = 64

const fit = (value: number) => Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, Math.round(value)))

const size = reactive(readSize())

function readSize(): { width: number; collapsed: boolean } {
  try {
    const raw = localStorage.getItem(SIDEBAR_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        typeof (parsed as { width?: unknown }).width === 'number' &&
        typeof (parsed as { collapsed?: unknown }).collapsed === 'boolean'
      ) {
        const value = parsed as { width: number; collapsed: boolean }
        return { width: fit(value.width), collapsed: value.collapsed }
      }
    }
  } catch {
    // 记录损坏就用默认值
  }
  return { width: WIDTH_DEFAULT, collapsed: true }
}

function persistSize() {
  try {
    localStorage.setItem(SIDEBAR_KEY, JSON.stringify(size))
  } catch {
    // 存不下只影响下次启动的记忆
  }
}

function toggleCollapsed() {
  size.collapsed = !size.collapsed
  persistSize()
}

/* 主区被点击时由 App 调用：展开态只是临时借用宽度，视线移开就收回。
   只由外部点击触发，侧栏内部（行、开关、拖宽手柄）不受影响。 */
function collapse() {
  if (size.collapsed) return
  size.collapsed = true
  persistSize()
}

defineExpose({ collapse })

const listEl = ref<HTMLElement | null>(null)
const pillEl = ref<HTMLElement | null>(null)

/* ── 滑动选中胶囊：一块圆角背景随选中项滑过去 ── */
let pillPlaced = false

function updatePill() {
  const nav = listEl.value
  const pill = pillEl.value
  if (!nav || !pill) return

  const target = nav.querySelector<HTMLElement>('.game-row[aria-selected="true"]')
  if (!target) {
    pill.style.opacity = '0'
    pillPlaced = false
    return
  }

  pill.style.height = `${target.offsetHeight}px`
  pill.style.transform = `translate3d(0, ${target.offsetTop}px, 0)`

  // 只有首次落位跳过过渡；导航切换保留过渡，胶囊才会滑到新行
  if (!pillPlaced) {
    pill.style.transition = 'none'
    void pill.offsetHeight
    pill.style.transition = ''
    pillPlaced = true
  }
  pill.style.opacity = '1'
}

let resizeObserver: ResizeObserver | undefined

onMounted(() => {
  void nextTick(updatePill)
  const nav = listEl.value
  if (!nav || typeof ResizeObserver === 'undefined') return
  resizeObserver = new ResizeObserver(() => updatePill())
  resizeObserver.observe(nav)
  for (const child of Array.from(nav.children)) resizeObserver.observe(child as Element)
})

watch(
  () => [activeKey.value, size.collapsed, size.width] as const,
  () => void nextTick(updatePill),
  { flush: 'post' },
)

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  dragging.value = false
})

/* ── 拖拽调宽：按住右缘手柄横向拖动；拖拽期间关掉宽度过渡避免「追手」感 ── */
const dragging = ref(false)
const gripEl = ref<HTMLElement | null>(null)
let dragStartX = 0
let dragStartWidth = 0

function onGripDown(event: PointerEvent) {
  if (size.collapsed) return
  dragging.value = true
  dragStartX = event.clientX
  dragStartWidth = size.width
  gripEl.value?.setPointerCapture(event.pointerId)
  event.preventDefault()
}

function onGripMove(event: PointerEvent) {
  if (!dragging.value) return
  size.width = fit(dragStartWidth + event.clientX - dragStartX)
}

function onGripUp(event: PointerEvent) {
  if (!dragging.value) return
  dragging.value = false
  gripEl.value?.releasePointerCapture(event.pointerId)
  persistSize()
}

function onGripReset() {
  size.width = WIDTH_DEFAULT
  persistSize()
}
</script>

<template>
  <aside
    class="sidebar pane"
    :class="{ collapsed: size.collapsed, dragging }"
    :style="{ '--sb-w': size.collapsed ? `${WIDTH_COLLAPSED}px` : `${size.width}px` }"
  >
    <!-- 列表：展开开关 / 首页 / 游戏库 / 设置，全部同一套行样式，展开与收缩只差文字 -->
    <nav ref="listEl" class="sb-nav" role="listbox" :aria-label="t('sidebar.nav')">
      <div ref="pillEl" class="sb-pill" aria-hidden="true" />

      <!-- 展开开关：与列表行同构（同一行高、同一徽标），两种形态观感一致 -->
      <button
        type="button"
        class="game-row sb-toggle-row"
        :aria-label="size.collapsed ? t('sidebar.expand') : t('sidebar.collapse')"
        :aria-expanded="!size.collapsed"
        :title="size.collapsed ? t('sidebar.expand') : t('sidebar.collapse')"
        @click="toggleCollapsed"
      >
        <span class="row-emblem">
          <Icon name="layout-sidebar" :size="20" />
        </span>
        <span class="row-body">
          <span class="row-name">{{ t('sidebar.collapse') }}</span>
        </span>
      </button>

      <!-- 首页：回到空白主页 -->
      <button
        type="button"
        class="game-row sb-home"
        role="option"
        :aria-selected="activeKey === HOME_KEY"
        :title="size.collapsed ? t('sidebar.home') : undefined"
        @click="emit('home')"
      >
        <span class="row-emblem">
          <Icon name="home" :size="20" />
        </span>
        <span class="row-body">
          <span class="row-name">{{ t('sidebar.home') }}</span>
        </span>
      </button>

      <!-- 游戏库：已入库游戏的封面网格 -->
      <button
        type="button"
        class="game-row sb-collection"
        role="option"
        :aria-selected="activeKey === COLLECTION_KEY"
        :title="size.collapsed ? t('sidebar.collection') : undefined"
        @click="emit('collection')"
      >
        <span class="row-emblem">
          <Icon name="layout-grid" :size="20" />
        </span>
        <span class="row-body">
          <span class="row-name">{{ t('sidebar.collection') }}</span>
        </span>
      </button>

      <!-- 设置固定在列表底部；外层只负责占位，胶囊仍按内部的行定位 -->
      <div class="sb-settings-slot" role="presentation">
        <button
          type="button"
          class="game-row sb-settings"
          role="option"
          :aria-selected="activeKey === SETTINGS_KEY"
          :title="size.collapsed ? t('sidebar.settings') : undefined"
          @click="emit('settings')"
        >
          <span class="row-emblem">
            <Icon name="settings" :size="20" />
          </span>
          <span class="row-body">
            <span class="row-name">{{ t('sidebar.settings') }}</span>
          </span>
        </button>
      </div>
    </nav>

    <!-- 拖拽调宽手柄：贴在侧栏右缘；双击恢复默认宽度。收缩态只用 CSS 停用，不摘节点 -->
    <div
      ref="gripEl"
      class="sb-grip"
      :title="t('sidebar.resize')"
      @pointerdown="onGripDown"
      @pointermove="onGripMove"
      @pointerup="onGripUp"
      @pointercancel="onGripUp"
      @dblclick="onGripReset"
    />
  </aside>
</template>

<style scoped>
.sidebar {
  width: var(--sb-w, 264px);
  /* 宽度属于布局变化，用无过冲曲线：弹簧回弹会把右缘连同遮蔽罩一起弹一下 */
  transition:
    width var(--dur-base) var(--ease-swift),
    background-color var(--dur-base) var(--ease),
    border-color var(--dur-base) var(--ease),
    opacity var(--dur-base) var(--ease);
}

/* 展开时给右缘一道投影，把「压在内容之上」这层关系说出来。
   面板同时换更厚的玻璃：底下的内容透上来会跟侧栏文字抢注意力。
   固定用黑色而不是 --ink：深色主题里 --ink 是浅色，混出来会变成发光边 */
.sidebar:not(.collapsed) {
  background-color: var(--pane-fill-strong);
  box-shadow: 10px 32px 20px -10px rgba(0, 0, 0, 0.28);
}

/* 拖拽期间关掉过渡，宽度直接跟手 */
.sidebar.dragging {
  transition: none;
  user-select: none;
}

/* 展开开关与首页：复用 .game-row 的行样式，只补分组间距。
   这两个间距在展开态与收缩态保持一致：一旦两态纵向排布不同，切换时行会整块上/下跳，
   选中胶囊却按旧位置做过渡，看起来就是胶囊与行错开几帧的抖动。 */
.sb-toggle-row {
  margin-bottom: 2px;
}

.sb-home {
  margin-bottom: 6px;
}

/* 导航：自上而下铺开，选中胶囊绝对定位在这层 */
.sb-nav {
  flex: 1;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 8px 8px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

/* 滑动选中胶囊：位移走 transform，不参与行内布局；缓动用匀加速匀减速，
   不带弹簧过冲——过冲会让胶囊在落位后回弹 1px，看起来像在抖。 */
.sb-pill {
  position: absolute;
  top: 0;
  left: 8px;
  right: 8px;
  border-radius: var(--r-control);
  background: var(--face-active);
  box-shadow: inset 0 1px 0 var(--line-top);
  opacity: 0;
  pointer-events: none;
  transition:
    transform var(--dur-base) var(--ease-swift),
    height var(--dur-base) var(--ease-swift),
    opacity var(--dur-fast) var(--ease);
}

/* 行状态统一由这四个变量表达：背景交给胶囊，行只管前景与按下反馈 */
.game-row {
  --row-ink: var(--ink-2);
  --row-emblem-ink: var(--ink-2);
  --row-surface: transparent;
  --row-scale: 1;

  position: relative;
  z-index: 1;
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 44px;
  padding: 0 8px;
  border-radius: var(--r-control);
  border: none;
  background: var(--row-surface);
  color: var(--row-ink);
  text-align: left;
  /* 文字滑出时裁在行内，避免收缩过程中溢出到主区 */
  overflow: hidden;
  transform: scale(var(--row-scale));
  transition:
    background var(--dur-fast) var(--ease),
    color var(--dur-fast) var(--ease),
    transform var(--dur-press) var(--ease);
}

.game-row:hover {
  --row-surface: var(--face);
  --row-ink: var(--ink);
}

.game-row:active {
  --row-scale: 0.98;
  --row-surface: var(--face-hover);
}

.game-row[aria-selected='true'] {
  --row-ink: var(--accent-text);
  --row-emblem-ink: var(--accent-text);
}

.game-row[aria-selected='true']:hover {
  --row-surface: var(--face);
}

.game-row[aria-selected='true']:active {
  --row-surface: var(--face-hover);
}

/* 图标槽统一为裸图标，走 currentColor，两态同一套。
   布局尺寸两态一致（30px）：槽盒一旦在过渡里变宽变高，
   槽里的图标每帧都会被重新居中到小数坐标，1.5px 描边就在相邻像素间反复取整，
   看起来就是展开时图标在抖。图标取 20px 也是同一个原因：(30 - 20) / 2 = 5，槽内偏移落在整数像素上。 */
.row-emblem {
  position: relative;
  width: 30px;
  height: 30px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 7px;
  color: var(--row-emblem-ink);
}

.row-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  /* 展开：轨道开到最后两成、行内横向位移也基本落定后才淡入，文字露面期间不再被挤、不再横移；
     收缩：立刻退场，别把文字一路挤成省略号 */
  transition: opacity var(--dur-fast) var(--ease) calc(var(--dur-base) * 0.8);
}

.collapsed .row-body {
  opacity: 0;
  transition: opacity var(--dur-press) var(--ease);
}

.row-name {
  font-size: var(--fs-body);
  font-weight: 600;
  letter-spacing: -0.1px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 折叠态：整行变成居中的裸图标，选中态仍由同一组行变量表达。
   居中靠「轨道内边距 + 行内边距 + 30px 图标槽」自然对位，不写 justify-content：
   它不可过渡，会在切换瞬间把图标甩到中间。 */
.collapsed .game-row {
  height: 44px;
  gap: 0;
}

/* 键盘焦点收在行内，不额外套一圈突出的紫色轮廓 */
.sb-nav .game-row:focus-visible {
  outline-color: color-mix(in srgb, var(--accent) 45%, transparent);
  outline-offset: -2px;
}

/* 设置槽：auto 外边距把设置推到侧栏底部；列表超出时退回固定间距 */
.sb-settings-slot {
  flex: none;
  margin-top: auto;
  padding-top: 6px;
}

/* 右缘调宽手柄：常规时隐形，悬停与拖拽时显出细高亮条 */
.sb-grip {
  position: absolute;
  top: 0;
  right: -3px;
  bottom: 0;
  width: 6px;
  cursor: col-resize;
  z-index: 5;
  border-radius: 3px;
  transition: background var(--dur-fast) var(--ease);
}

.sb-grip:hover,
.sidebar.dragging .sb-grip {
  background: color-mix(in srgb, var(--accent) 40%, transparent);
}

/* 收缩态手柄留在原位但不接事件：节点常驻，展开时不必重挂 */
.collapsed .sb-grip {
  pointer-events: none;
}
</style>
