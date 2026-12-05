import './css/EulaDocument.css'
import { useMemo } from 'react'

interface EulaDocumentProps {
  text: string
}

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
// 解析成结构再逐块渲染：把远端文本交给 dangerouslySetInnerHTML，等于让它决定要建哪些节点。
function inline(raw: string): string {
  return raw
    .replace(linkPattern, (_match, label: string, url: string) =>
      label && label !== url ? label : url,
    )
    .replace(boldPattern, '$1')
    .trim()
}

function parseBlocks(text: string): Block[] {
  const result: Block[] = []
  let bullets: string[] | null = null
  let numbered: string[] | null = null

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()

    // 空行只隔开段落，不打断列表：摘要里 14 条编号项之间都隔着空行，按空行断开会碎成 14 个单条列表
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
}

export default function EulaDocument({ text }: EulaDocumentProps) {
  const blocks = useMemo(() => parseBlocks(text), [text])

  return (
    <div className="eula-doc">
      {blocks.map((block, index) => {
        if (block.kind === 'heading' && block.level === 1) {
          return (
            <h2 key={index} className="eula-heading eula-h1">
              {block.text}
            </h2>
          )
        }
        if (block.kind === 'heading' && block.level === 2) {
          return (
            <h3 key={index} className="eula-heading eula-h2">
              {block.text}
            </h3>
          )
        }
        if (block.kind === 'heading' && block.level === 3) {
          return (
            <h4 key={index} className="eula-heading eula-h3">
              {block.text}
            </h4>
          )
        }
        if (block.kind === 'bullets') {
          return (
            <ul key={index} className="eula-list">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{item}</li>
              ))}
            </ul>
          )
        }
        if (block.kind === 'numbered') {
          return (
            <ol key={index} className="eula-list eula-numbered" start={block.start}>
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{item}</li>
              ))}
            </ol>
          )
        }
        return (
          <p key={index} className="eula-paragraph">
            {block.text}
          </p>
        )
      })}
    </div>
  )
}
