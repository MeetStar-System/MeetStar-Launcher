/**
 * 内容数据（游戏介绍、小贴士）的界面语言口径。
 * 内容只有中英两份：其它 locale 归并到英文（与语言包的回落方向一致）。
 */
export type ContentLocale = 'zh' | 'en'

/** 界面语言归并成内容口径：zh 开头走中文，其余（含 en、de 等）走英文 */
export function toContentLocale(locale: string): ContentLocale {
  return locale.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}
