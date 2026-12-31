import zh from '../../i18n/locales/accountAgreement.zh-CN.txt?raw'
import en from '../../i18n/locales/accountAgreement.en-US.txt?raw'

// 标题交给弹窗，章节按原有编号套用文档组件的标题层级。
function formatAgreement(text: string) {
  const [title, ...lines] = text.split(/\r?\n/)
  const body = lines
    .map((line) => {
      if (line === '---') return ''
      return /^(?:[一二三四五六七八九十]+、|[IVX]+\. )/.test(line) ? `## ${line}` : line
    })
    .join('\n')
  return { title, body }
}

/** 登录和注册共用的本地协议，与平台返回的协议独立。 */
export const agreements = { 'zh-CN': formatAgreement(zh), 'en-US': formatAgreement(en) }
