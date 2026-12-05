<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ text: string }>()

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'bullets'; items: string[] }
  | { kind: 'numbered'; start: number; items: string[] }

const headingPattern = /^(#{1,3})\s+(.*)$/
const bulletPattern = /^[-*]\s+(.*)$/
const numberedPattern = /^(\d+)\.\s+(.*)$/
const linkPattern = /\[([^\]]*)\]\(([^)]*)\)/g
const boldPattern = /\*\*(.+?)\*\*/g

// 正文是 Paradox 返回的 Markdown，这里只覆盖它实际用到的语法：标题、段落、两种列表、行内链接与加粗。
// 解析成结构再逐块渲染：把远端文本交给 v-html，等于让它决定要建哪些节点。
function inline(raw: string): string {
  return raw
    .replace(linkPattern, (_match, label: string, url: string) =>
      label && label !== url ? label : url,
    )
    .replace(boldPattern, '$1')
    .trim()
}

const blocks = computed<Block[]>(() => {
  const result: Block[] = []
  let bullets: string[] | null = null
  let numbered: string[] | null = null

  for (const line of props.text.split(/\r?\n/)) {
    const trimmed = line.trim()

    // 空行只隔开段落，不打断列表：摘要里 14 条编号项之间都隔着空行，按空行断开会碎成 14 个单条列表。
    if (!trimmed) {
      continue
    }

    const heading = headingPattern.exec(trimmed)
    if (heading) {
      bullets = null
      numbered = null
      result.push({ kind: 'heading', level: heading[1].length, text: inline(heading[2]) })
      continue
    }

    const bullet = bulletPattern.exec(trimmed)
    if (bullet) {
      numbered = null
      if (!bullets) {
        bullets = []
        result.push({ kind: 'bullets', items: bullets })
      }
      bullets.push(inline(bullet[1]))
      continue
    }

    const ordered = numberedPattern.exec(trimmed)
    if (ordered) {
      bullets = null
      if (!numbered) {
        numbered = []
        result.push({ kind: 'numbered', start: Number(ordered[1]), items: numbered })
      }
      numbered.push(inline(ordered[2]))
      continue
    }

    bullets = null
    numbered = null
    result.push({ kind: 'paragraph', text: inline(trimmed) })
  }

  return result
})
</script>

<template>
  <div class="eula-doc">
    <template v-for="(block, index) in blocks" :key="index">
      <h2 v-if="block.kind === 'heading' && block.level === 1" class="eula-heading eula-h1">
        {{ block.text }}
      </h2>
      <h3 v-else-if="block.kind === 'heading' && block.level === 2" class="eula-heading eula-h2">
        {{ block.text }}
      </h3>
      <h4 v-else-if="block.kind === 'heading' && block.level === 3" class="eula-heading eula-h3">
        {{ block.text }}
      </h4>
      <ul v-else-if="block.kind === 'bullets'" class="eula-list">
        <li v-for="(item, itemIndex) in block.items" :key="itemIndex">{{ item }}</li>
      </ul>
      <ol
        v-else-if="block.kind === 'numbered'"
        class="eula-list eula-numbered"
        :start="block.start"
      >
        <li v-for="(item, itemIndex) in block.items" :key="itemIndex">{{ item }}</li>
      </ol>
      <p v-else-if="block.kind === 'paragraph'" class="eula-paragraph">{{ block.text }}</p>
    </template>
  </div>
</template>

<style scoped>
.eula-doc {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: var(--fs-sm);
  line-height: 1.75;
  color: var(--ink-2);
}

.eula-heading {
  margin: 10px 0 0;
  font-weight: 600;
  line-height: 1.45;
  color: var(--ink);
}

.eula-h1 {
  margin-top: 0;
  font-size: var(--fs-title);
}

.eula-h2 {
  font-size: var(--fs-body);
}

.eula-h3 {
  font-size: var(--fs-sm);
}

.eula-paragraph {
  margin: 0;
}

/* 全局 reset 把 ul/ol 的 list-style 清成 none，这里显式声明项目符号与编号，否则整段列表看不出是列表。 */
.eula-list {
  margin: 0;
  padding-left: 20px;
  list-style: disc outside;
}

.eula-numbered {
  list-style: decimal outside;
}

.eula-list li + li {
  margin-top: 5px;
}
</style>
