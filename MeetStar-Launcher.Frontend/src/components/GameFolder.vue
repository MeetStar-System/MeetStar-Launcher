<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { coverFor } from '../game-covers'
import type { LauncherApp } from '../types'

/**
 * 首页左下角的游戏夹：没有外壳，就是左下角一叠牌。
 * 当前选中的游戏排在最后一张，合着时露出的就是它的封面；
 * 鼠标移上来摊成扇形（最多 8 张，指针指着哪张就把它抽出来，点它进游戏），
 * 点牌堆左边那张空白卡把这摞牌摊成横排，横排上点哪张进哪个游戏。
 *
 * 三段状态而不是布尔量：叠着、扇形、横排是三种排布，卡片位置与层叠都不同，
 * 用一个 open 标志再派生子状态会让模板里到处判断「打开了但还没摊」。
 */
const props = defineProps<{ apps: LauncherApp[]; selectedName?: string | null }>()

const emit = defineEmits<{
  select: [name: string]
  more: []
}>()

const { t } = useI18n()

/** 横排最多摊 8 张，多出来的收进「更多」；再长就要横向滚动，找牌反而更慢 */
const MAX_CARDS = 8

type Stage = 'closed' | 'pile' | 'row'

const stage = ref<Stage>('closed')

/**
 * 牌堆最后一张画在最上层，所以把当前选中的游戏放到最后，
 * 合着时露出的就是这款游戏的封面；切换游戏后不用重新组织整个列表。
 */
const orderedApps = computed(() => {
  const current = props.selectedName
    ? props.apps.find((app) => app.name === props.selectedName)
    : undefined
  if (!current) return props.apps.slice(0, MAX_CARDS)

  const others = props.apps.filter((app) => app !== current)
  return [...others.slice(0, MAX_CARDS - 1), current]
})

const cards = computed(() =>
  orderedApps.value.map((app, index) => ({
    app,
    index,
    cover: coverFor(app.name),
    initial: app.name.trim().charAt(0).toUpperCase() || '?',
  })),
)

const rest = computed(() => Math.max(0, props.apps.length - MAX_CARDS))

/* 牌堆后面那张空白卡：点它把这摞牌摊成横排。
   摊开后的收起走点空白 / Esc / 移开鼠标，所以这里只朝一个方向走 */
function spread() {
  cancelClose()
  hovered.value = null
  stage.value = 'row'
  /* 焦点跟到横排第一张：空白卡马上要被收走，不接住的话键盘用户按完回车焦点掉回页面开头 */
  nextTick(() => trayEl.value?.querySelector<HTMLElement>('.gf-card')?.focus())
}

const rootEl = ref<HTMLElement | null>(null)
const pileEl = ref<HTMLElement | null>(null)
const trayEl = ref<HTMLElement | null>(null)

/* 抽出哪一张由指针的横坐标算，不靠 :hover：
   牌是绝对定位且带旋转，悬停后自己会上移，一旦交给浏览器做 :hover 命中，
   指针所在的位置就在「牌在」与「牌走」之间来回切换，两张牌跟着抽搐。
   这里按指针离哪张牌的横向中心最近来选，牌怎么动都不影响判定。
   最后面那张空白卡单独占一个值：它也是可点的，同样要能被指着选中 */
const hovered = ref<number | 'blank' | null>(null)

function indexAt(clientX: number): number | null {
  const buttons = pileEl.value?.querySelectorAll<HTMLElement>('.gf-pile-card')
  if (!buttons?.length) return null
  let best = 0
  let bestDistance = Number.POSITIVE_INFINITY
  buttons.forEach((el, index) => {
    const rect = el.getBoundingClientRect()
    const distance = Math.abs(clientX - (rect.left + rect.width / 2))
    if (distance < bestDistance) {
      bestDistance = distance
      best = index
    }
  })
  return best
}

function onPileMove(event: PointerEvent) {
  /* 指针压在空白卡上就选中它：按最近中心算会顶出最左边那张牌，看着像误触 */
  if (event.target instanceof Element && event.target.closest('.gf-blank')) {
    hovered.value = 'blank'
    return
  }
  hovered.value = indexAt(event.clientX)
}

function onPileLeave() {
  hovered.value = null
}

/* 牌设了 pointer-events: none，鼠标点不到那 8 个按钮，落点由这里换算；
   键盘仍然走按钮自己的 click（下面 .stop 掉，不回到这里） */
function onPileClick(event: MouseEvent) {
  const index = indexAt(event.clientX)
  if (index === null) return
  const card = cards.value[index]
  if (card) onPick(card.app.name)
}

function close() {
  cancelClose()
  hovered.value = null
  stage.value = 'closed'
}

/* 移开鼠标后延时收起：牌堆靠左，指针只是路过就立刻合上会让人抓不住 */
const CLOSE_DELAY = 200

let closeTimer: ReturnType<typeof setTimeout> | undefined

function cancelClose() {
  if (closeTimer !== undefined) {
    clearTimeout(closeTimer)
    closeTimer = undefined
  }
}

/* 悬停与键盘聚焦共用：合着时开到一摞。已经摊开的横排不因为指针挪一下就降级 */
function open() {
  cancelClose()
  hovered.value = null
  if (stage.value === 'closed') stage.value = 'pile'
}

function onEnter() {
  open()
}

function onLeave() {
  cancelClose()
  /* 只对悬停摊开的扇形生效：横排是点出来的，指针一挪就收走等于白点一下；
     横排靠点空白、Esc 或选中一张牌来收 */
  if (stage.value === 'row') return
  closeTimer = setTimeout(close, CLOSE_DELAY)
}

/* 键盘 Tab 进来也得能展开，否则只做悬停的话键盘用户看不到叠着的是哪些游戏；
   焦点移到组件外才收 */
function onFocusOut(event: FocusEvent) {
  const to = event.relatedTarget
  if (rootEl.value && to instanceof Node && rootEl.value.contains(to)) return
  /* 焦点掉到 null 有两种来源：点空白卡摊开时那张按钮被 v-show 收走，
     浏览器把焦点丢掉；或者点了不接收焦点的空白处（那种由 onOutside 收）。
     横排是点出来的，不拿这两种当收起信号；Tab 到别的控件时 relatedTarget 才有值 */
  if (!to && stage.value === 'row') return
  close()
}

function onPick(name: string) {
  close()
  emit('select', name)
}

function onMore() {
  close()
  emit('more')
}

/* 点空白处收起：pointerdown 就收，不等 click，免得拖动选择文字时被误判成点击 */
function onOutside(event: Event) {
  if (stage.value === 'closed') return
  const root = rootEl.value
  if (root && event.target instanceof Node && root.contains(event.target)) return
  close()
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && stage.value !== 'closed') close()
}

onMounted(() => {
  document.addEventListener('pointerdown', onOutside, true)
  window.addEventListener('keydown', onKey)
})

onBeforeUnmount(() => {
  cancelClose()
  document.removeEventListener('pointerdown', onOutside, true)
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div
    ref="rootEl"
    class="gf"
    @mouseenter="onEnter"
    @mouseleave="onLeave"
    @focusin="open"
    @focusout="onFocusOut"
  >
    <!-- 摊开：从牌堆往右发牌，逐张递进 -->
    <Transition name="gf-tray">
      <div v-if="stage === 'row'" ref="trayEl" class="gf-tray" :aria-label="t('home.folder.label')">
        <button
          v-for="card in cards"
          :key="card.app.name"
          type="button"
          class="gf-card"
          :style="{ '--i': card.index }"
          :title="card.app.name"
          @click="onPick(card.app.name)"
        >
          <span class="gf-art">
            <img v-if="card.cover" :src="card.cover" :alt="card.app.name" loading="lazy" />
            <span v-else class="gf-initial">{{ card.initial }}</span>
            <span class="gf-name">{{ card.app.name }}</span>
          </span>
        </button>

        <button
          v-if="rest > 0"
          type="button"
          class="gf-card gf-card-more"
          :style="{ '--i': cards.length }"
          :title="t('home.folder.more')"
          @click="onMore"
        >
          <span class="gf-art gf-more-art">
            <span class="gf-more-num">+{{ rest }}</span>
            <span class="gf-more-label">{{ t('home.folder.more') }}</span>
          </span>
        </button>
      </div>
    </Transition>

    <!-- 牌堆：合着是一叠牌，悬停摊成扇形；指针指着哪张就把它抽出来，点它进游戏 -->
    <div
      v-show="stage !== 'row'"
      ref="pileEl"
      class="gf-pile"
      :class="{ 'is-open': stage === 'pile' }"
      role="group"
      :aria-label="t('home.folder.label')"
      @pointermove="onPileMove"
      @pointerleave="onPileLeave"
      @click="onPileClick"
    >
      <!-- 排在最后面的空白卡：点它把这摞摊成横排 -->
      <button
        type="button"
        class="gf-blank"
        :class="{ 'is-out': hovered === 'blank' }"
        :aria-label="t('home.folder.fan')"
        @click.stop="spread"
      >
        <span class="gf-blank-face" />
      </button>
      <button
        v-for="card in cards"
        :key="card.app.name"
        type="button"
        class="gf-pile-card"
        :class="{ 'is-out': hovered === card.index }"
        :style="{ '--n': card.index }"
        :aria-label="card.app.name"
        @click.stop="onPick(card.app.name)"
        @focus="hovered = card.index"
      >
        <span class="gf-pile-face">
          <img v-if="card.cover" :src="card.cover" :alt="card.app.name" loading="lazy" />
          <span v-else class="gf-initial">{{ card.initial }}</span>
          <span class="gf-name">{{ card.app.name }}</span>
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.gf {
  position: absolute;
  left: 0;
  bottom: 0;
  max-width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  z-index: 2;
}

/* ── 牌堆 ── */
/* 容器就是悬停判定区：牌高 174 + 抽出 38，指针跟着抽出的牌往上走时仍在容器里 */
.gf-pile {
  position: relative;
  width: 160px;
  height: 212px;
  /* 抽出的牌带的 z-index 只在堆内生效 */
  isolation: isolate;
  cursor: pointer;
}

/* 合着：一叠牌，每张错开 1.2px，看上去是叠着的而不是散开的 */
.gf-pile-card {
  position: absolute;
  left: calc(50% - 58px);
  bottom: 0;
  width: 116px;
  height: 174px;
  padding: 0;
  border: 0;
  background: none;
  /* 指针只认容器：牌自己接事件的话，牌一抽出指针就落到下层那张上，两张来回抽 */
  pointer-events: none;
  transform-origin: 50% 100%;
  transform: translateX(calc((var(--n) - 3.5) * 1.2px));
  transition:
    transform var(--dur-base) var(--ease-overshoot),
    translate var(--dur-base) var(--ease-overshoot);
}

/* 叠在最后面的空白卡：合着时藏进牌堆里，悬停摊开才露出来，点它把这摞摊成横排。
   命中区只用 clip-path 留下外侧那条，否则它会替整叠牌接走点击（牌自己是 pointer-events: none） */
.gf-blank {
  position: absolute;
  left: calc(50% - 58px);
  bottom: 0;
  width: 116px;
  height: 174px;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  clip-path: inset(0 calc(100% - 26px) 0 0);
  transform-origin: 50% 100%;
  transform: translateX(-4px);
  transition:
    transform var(--dur-base) var(--ease-overshoot),
    opacity var(--dur-fast) var(--ease);
}

.gf-pile.is-open .gf-blank {
  opacity: 1;
  pointer-events: auto;
  transform: translateX(-22px) rotate(-9deg);
}

/* 选中态：和牌一样往上抬一点，说明这张也是能点的 */
.gf-pile.is-open .gf-blank.is-out {
  transform: translate(-26px, -12px) rotate(-11deg);
}

.gf-blank.is-out .gf-blank-face {
  box-shadow: var(--shadow-pop);
}

.gf-blank-face {
  position: absolute;
  inset: 0;
  display: block;
  border: 1px solid var(--line);
  border-radius: 10px;
  background-color: var(--face-sunken);
  box-shadow: var(--shadow-card);
  transition: box-shadow var(--dur-fast) var(--ease);
}

/* 悬停：摊成扇形，每张错开 4px 并转 1.7° */
.gf-pile.is-open .gf-pile-card {
  transform: translateX(calc((var(--n) - 3.5) * 4px)) rotate(calc((var(--n) - 3.5) * 1.7deg));
}

/* 牌面单独一层：抽出的位移只作用在这里，按钮盒子不动，圆角裁切也留在这层上。
   入场动画也放这层：按钮的 translate 留给悬停抽出，两套位移互不覆盖 */
.gf-pile-face {
  position: absolute;
  inset: 0;
  display: block;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 10px;
  background-color: var(--face-sunken);
  /* 合着时整叠压成黑白，摊开或抽出时才恢复彩色：首页角落不跟主视觉抢颜色 */
  filter: grayscale(1);
  transition:
    box-shadow var(--dur-fast) var(--ease),
    filter var(--dur-base) var(--ease);
  animation: gf-rise var(--dur-enter) var(--ease-overshoot) backwards;
  animation-delay: calc(var(--stagger) * var(--n, 0));
}

.gf-pile.is-open .gf-pile-face,
.gf-pile-card.is-out .gf-pile-face {
  filter: grayscale(0);
}

.gf-pile-face img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

@keyframes gf-rise {
  from {
    opacity: 0;
    translate: 0 14px;
  }
}

/* 抽出用独立的 translate，不写 transform：扇形偏移与倾角还挂在 transform 上，
   重写它就得把公式再抄一遍；这样抽出后牌仍保持原来的倾角 */
.gf-pile-card.is-out {
  translate: 0 -38px;
  z-index: 2;
}

.gf-pile-card.is-out .gf-pile-face {
  box-shadow: var(--shadow-pop);
}

.gf-pile-card:focus-visible {
  outline: none;
}

/* ── 摊开的横排 ── */
.gf-tray {
  display: flex;
  align-items: flex-end;
  max-width: 100%;
  /* 上方留出抬起的高度，否则悬停的牌被滚动容器裁掉 */
  padding: 20px 6px 0 0;
  margin-bottom: 12px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}

.gf-tray::-webkit-scrollbar {
  height: 0;
}

.gf-card {
  position: relative;
  flex: none;
  width: 116px;
  height: 174px;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
  transition: transform var(--dur-base) var(--ease-overshoot);
  animation: gf-deal var(--dur-enter) var(--ease-overshoot) backwards;
  animation-delay: calc(var(--stagger) * min(var(--i, 0), 9));
}

/* 相邻牌只压一道边：压太多只剩一条竖缝，认不出是哪款游戏。
   8 张牌 116 宽压 12 就是 964px，主区放得下，不用横向滚动 */
.gf-card + .gf-card {
  margin-left: -12px;
}

.gf-card:hover,
.gf-card:focus-visible {
  transform: translateY(-12px);
  z-index: 3;
}

.gf-card:focus-visible {
  outline: none;
}

.gf-art {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: var(--face-sunken);
  box-shadow: var(--shadow-card);
  transition: box-shadow var(--dur-fast) var(--ease);
}

.gf-card:hover .gf-art,
.gf-card:focus-visible .gf-art {
  box-shadow: var(--shadow-pop);
}

.gf-art img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.gf-initial {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-size: 30px;
  font-weight: 600;
  color: var(--ink-3);
}

/* 名字只给抽出或抬起的那张看：压在下面的牌只露几像素，常显一定被截断 */
.gf-name {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 20px 9px 8px;
  background: var(--pop-fill);
  backdrop-filter: blur(10px) saturate(var(--pane-sat));
  -webkit-backdrop-filter: blur(10px) saturate(var(--pane-sat));
  color: var(--ink);
  font-size: var(--fs-meta);
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: 0;
  transform: translateY(6px);
  /* 上缘淡出，玻璃底与封面之间不留一条直角横线；这里改的是透明度，不叠可见渐变 */
  -webkit-mask-image: linear-gradient(to top, #000 52%, transparent);
  mask-image: linear-gradient(to top, #000 52%, transparent);
  transition:
    opacity var(--dur-fast) var(--ease),
    transform var(--dur-fast) var(--ease);
}

.gf-card:hover .gf-name,
.gf-card:focus-visible .gf-name,
.gf-pile-card.is-out .gf-name,
.gf-pile-card:focus-visible .gf-name {
  opacity: 1;
  transform: none;
}

.gf-card-more .gf-art {
  display: grid;
  place-items: center;
  align-content: center;
  gap: 2px;
  background-color: var(--face);
  border-style: dashed;
}

.gf-more-num {
  font-family: var(--font-display);
  font-size: 22px;
  font-weight: 600;
  color: var(--ink-2);
  font-variant-numeric: tabular-nums;
}

.gf-more-label {
  font-size: var(--fs-micro);
  letter-spacing: var(--tracking-label);
  text-transform: uppercase;
  color: var(--ink-3);
}

@keyframes gf-deal {
  from {
    opacity: 0;
    transform: translate3d(-16px, 24px, 0) rotate(-7deg);
  }
}

/* 收起：整排下沉淡出，比整块直接消失更接近塞回牌堆 */
.gf-tray-leave-active {
  transition:
    opacity var(--dur-fast) var(--ease),
    transform var(--dur-fast) var(--ease);
}

.gf-tray-leave-to {
  opacity: 0;
  transform: translateY(10px);
}
</style>
