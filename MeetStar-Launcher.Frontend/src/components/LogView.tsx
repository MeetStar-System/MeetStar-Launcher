/**
 * 运行日志查看面板。
 *
 * 挂载时列一次可读文件（`host.log` 与前 10 份轮转产物），默认打开最新的
 * `host.log`；切换文件即重新拉取全文。之后订阅 `log.written` 把新行追加到列表
 * （新行只属于当前文件，切到历史轮转产物时不再追加）。
 * 搜索框按子串过滤，级别下拉按 logLevelOf 过滤，ERROR/WARN 行单独着色。
 * 用户可见文案全部取 `logView.*` 语言包，面板复用 ModalDialog 的对话框骨架。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocale } from '../i18n/react'
import { listLogFiles, logLevelOf, readLog, type ParsedLogLevel } from '../api/logs'
import { onLogWritten } from '../api/bus'
import Btn from './ui/Btn'
import Icon from './ui/Icon'
import Input from './ui/Input'
import ModalDialog from './ui/ModalDialog'
import './css/LogView.css'

interface LogViewProps {
  onClose: () => void
}

/** 当前日志文件名：轮转后的 host.log 仍是写入目标。 */
const CURRENT_LOG = 'host.log'

/** 级别下拉的可选值；'ALL' 表示不过滤级别。 */
type LevelFilter = 'ALL' | Exclude<ParsedLogLevel, 'UNKNOWN'>

/** 用宿主事件里拆分出的字段拼回一条落盘日志行，供列表按行渲染与着色。 */
function formatEventLine(level: string, tag: string, message: string, at: Date): string {
  const stamp = [
    at.getFullYear(),
    String(at.getMonth() + 1).padStart(2, '0'),
    String(at.getDate()).padStart(2, '0'),
  ].join('-')
  const time = [
    String(at.getHours()).padStart(2, '0'),
    String(at.getMinutes()).padStart(2, '0'),
    String(at.getSeconds()).padStart(2, '0'),
  ].join(':')
  const millis = String(at.getMilliseconds()).padStart(3, '0')
  return `${stamp} ${time}.${millis} [${level}] [${tag}] ${message}`
}

/** 把整份日志内容按换行拆成行；末尾空行不计入列表。 */
function splitLines(content: string): string[] {
  return content
    .split(/\r?\n/)
    .filter((line, index, all) => !(line === '' && index === all.length - 1))
}

export default function LogView({ onClose }: LogViewProps) {
  const { t } = useLocale()
  const [files, setFiles] = useState<string[]>([CURRENT_LOG])
  const [activeFile, setActiveFile] = useState(CURRENT_LOG)
  const [lines, setLines] = useState<string[]>([])
  const [truncated, setTruncated] = useState(false)
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState<LevelFilter>('ALL')
  /** 刷新按钮触发重新拉取：自增序号让 effect 重新执行。 */
  const [refreshToken, setRefreshToken] = useState(0)

  // 文件清单只在挂载与手动刷新时变：轮转发生在写盘路径，不需实时跟随
  useEffect(() => {
    let cancelled = false
    void listLogFiles().then((next) => {
      if (cancelled) return
      setFiles(next)
      // 当前选中项已被轮转清掉时回到当前文件，避免停在一个不存在的名字上
      setActiveFile((current) => (next.includes(current) ? current : CURRENT_LOG))
    })
    return () => {
      cancelled = true
    }
  }, [refreshToken])

  useEffect(() => {
    // 每次 effect 自己的取消标记：StrictMode 双挂载时首轮的 cleanup 先于
    // 它的 .then() 落位，单靠共享 ref 会让那一条订阅漏掉 unlisten。
    let cancelled = false

    void (async () => {
      try {
        const content = await readLog(activeFile)
        if (cancelled) return
        setLines(splitLines(content.content))
        setTruncated(content.truncated)
      } catch {
        // 读取失败时保留空列表与提示行，面板仍可订阅后续新行
      }
    })()

    // 只有当前文件会继续增长；翻到轮转产物时不该把新行拼进历史文件
    if (activeFile !== CURRENT_LOG) {
      return () => {
        cancelled = true
      }
    }

    let unlisten: (() => void) | null = null
    void onLogWritten((event) => {
      if (cancelled) return
      const line = formatEventLine(event.level, event.tag, event.message, new Date())
      setLines((current) => [...current, line])
    }).then((fn) => {
      if (cancelled) fn()
      else unlisten = fn
    })

    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [activeFile, refreshToken])

  const refresh = useCallback(() => {
    setRefreshToken((token) => token + 1)
  }, [])

  /** 过滤后的行：级别与子串两道条件都满足才保留。 */
  const visibleLines = useMemo(() => {
    const needle = query.trim()
    return lines.filter((line) => {
      if (level !== 'ALL' && logLevelOf(line) !== level) return false
      return needle === '' || line.includes(needle)
    })
  }, [lines, query, level])

  const levelOptions: { value: LevelFilter; label: string }[] = [
    { value: 'ALL', label: t('logView.levelAll') },
    { value: 'DEBUG', label: t('logView.levelDebug') },
    { value: 'INFO', label: t('logView.levelInfo') },
    { value: 'WARN', label: t('logView.levelWarn') },
    { value: 'ERROR', label: t('logView.levelError') },
  ]

  return (
    <ModalDialog
      open
      title={t('logView.title')}
      width={720}
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <Btn onClick={refresh}>
            <Icon name="refresh" size={13} />
            {t('logView.refresh')}
          </Btn>
          <Btn variant="ghost" onClick={onClose}>
            {t('logView.close')}
          </Btn>
        </>
      }
    >
      <div className="log-toolbar">
        <div className="log-search">
          <Input
            value={query}
            placeholder={t('logView.searchPlaceholder')}
            aria-label={t('logView.search')}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        {files.length > 1 && (
          <select
            className="log-level"
            value={activeFile}
            aria-label={t('logView.file')}
            onChange={(event) => setActiveFile(event.target.value)}
          >
            {files.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        )}
        <select
          className="log-level"
          value={level}
          aria-label={t('logView.levelAll')}
          onChange={(event) => setLevel(event.target.value as LevelFilter)}
        >
          {levelOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {truncated && <div className="log-truncated">{t('logView.truncated')}</div>}

      <div className="log-lines" role="log" aria-label={t('logView.title')}>
        {visibleLines.length === 0 ? (
          <p className="log-empty">{t('logView.empty')}</p>
        ) : (
          visibleLines.map((line, index) => {
            const parsed = logLevelOf(line)
            const tone = parsed === 'ERROR' ? 'error' : parsed === 'WARN' ? 'warn' : 'default'
            return (
              <div key={`${index}-${line}`} className={`log-line log-line-${tone}`}>
                {line}
              </div>
            )
          })
        )}
      </div>
    </ModalDialog>
  )
}
