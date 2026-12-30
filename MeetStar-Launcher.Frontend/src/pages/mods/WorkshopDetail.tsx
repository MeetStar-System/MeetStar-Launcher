import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { searchWorkshop, type WorkshopItem } from '../../api/mods'
import Btn from '../../components/ui/Btn'
import Icon from '../../components/ui/Icon'
import ModalDialog from '../../components/ui/ModalDialog'
import RefreshIcon from '../../components/ui/RefreshIcon'
import { useLocale } from '../../i18n/react'
import { useEnter } from '../../motion'
import WorkshopPreview from './WorkshopPreview'
import './WorkshopDetail.css'

interface Props {
  game: string
  snapshot: WorkshopItem
  external: boolean
  action: (item: WorkshopItem) => ReactNode
  actionError: string
  openItem: (id: string) => void
}

function Gallery({ item }: { item: WorkshopItem }) {
  const { t } = useLocale()
  const [chosen, setChosen] = useState<string | null>(null)
  const [zoomed, setZoomed] = useState(false)
  const images = [
    ...new Set([...(item.preview ? [item.preview] : []), ...(item.details?.previews ?? [])]),
  ]
  const current = chosen && images.includes(chosen) ? chosen : (images[0] ?? null)
  const preview = <WorkshopPreview key={current} item={{ ...item, preview: current }} />
  if (!current) return <div className="workshop-cover">{preview}</div>
  return (
    <div className="workshop-gallery">
      <Btn
        variant="ghost"
        className="workshop-cover"
        aria-label={t('workshop.zoom')}
        onClick={() => setZoomed(true)}
      >
        {preview}
      </Btn>
      {images.length > 1 && (
        <div className="workshop-thumbnails">
          {images.map((url, index) => (
            <Btn
              key={url}
              variant="ghost"
              aria-pressed={current === url}
              aria-label={t('workshop.picture', { number: index + 1 })}
              onClick={() => setChosen(url)}
            >
              <WorkshopPreview item={{ ...item, preview: url }} />
            </Btn>
          ))}
        </div>
      )}
      <ModalDialog title={item.title} width={1080} open={zoomed} onClose={() => setZoomed(false)}>
        <div className="workshop-zoom">{preview}</div>
      </ModalDialog>
    </div>
  )
}

// 仅解析成对的排版标签。链接保留可读文本，不执行工坊作者提供的 HTML 或外部资源。
function description(text: string): ReactNode {
  const parts: ReactNode[] = []
  const tags = /\[(h[123]|b|i|u|strike|code|quote|url|img)(?:=[^\]]*)?\]([\s\S]*?)\[\/\1\]/gi
  let offset = 0
  for (const match of text.matchAll(tags)) {
    parts.push(text.slice(offset, match.index))
    const key = match.index
    const content = match[2]
    switch (match[1].toLowerCase()) {
      case 'h1':
      case 'h2':
      case 'h3':
        parts.push(<h3 key={key}>{content}</h3>)
        break
      case 'b':
        parts.push(<strong key={key}>{content}</strong>)
        break
      case 'i':
        parts.push(<em key={key}>{content}</em>)
        break
      case 'u':
        parts.push(<u key={key}>{content}</u>)
        break
      case 'strike':
        parts.push(<s key={key}>{content}</s>)
        break
      case 'code':
        parts.push(<code key={key}>{content}</code>)
        break
      case 'quote':
        parts.push(<blockquote key={key}>{content}</blockquote>)
        break
      case 'img':
        break
      default:
        parts.push(content)
    }
    offset = key + match[0].length
  }
  parts.push(text.slice(offset))
  return parts
}

/** 优先显示列表快照，按编号补全资料。失败保留快照并允许重试。 */
export default function WorkshopDetail({
  game,
  snapshot,
  external,
  action,
  actionError,
  openItem,
}: Props) {
  const { t, locale } = useLocale()
  const panel = useEnter<HTMLElement>('rise')
  const heading = useRef<HTMLHeadingElement>(null)
  const [item, setItem] = useState(snapshot)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(!external && !snapshot.details)
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    if (external || snapshot.details) return
    let disposed = false
    void searchWorkshop(game, { query: snapshot.id, page: 1, sort: 'relevant', tag: '' })
      .then(({ items }) => {
        if (disposed) return
        const found = items.find((entry) => entry.id === snapshot.id)
        if (found) setItem(found)
        else setFailed(true)
      })
      .catch((error) => {
        if (disposed) return
        setFailed(true)
        console.warn('工坊详情读取失败', error)
      })
      .finally(() => {
        if (!disposed) setLoading(false)
      })
    return () => {
      disposed = true
    }
  }, [game, snapshot, external, attempt])
  const info = item.details
  const date = (time: number) => new Date(time * 1000).toLocaleDateString(locale)
  const stats = [
    [t('workshop.visitors'), info?.visitors],
    [t('workshop.subscribers'), info?.subscribers],
    [t('workshop.favorites'), info?.favorites],
  ] as const
  return (
    <article className="workshop-detail" ref={panel}>
      <header className="workshop-detail-title">
        <div>
          <div className="workshop-path">
            {game} · {t('workshop.tab')} · {item.id}
          </div>
          <h2 tabIndex={-1} ref={heading}>
            {item.title}
          </h2>
        </div>
        {info && info.votesUp + info.votesDown > 0 && (
          <div className="workshop-rating">
            <strong>{Math.round((100 * info.votesUp) / (info.votesUp + info.votesDown))}%</strong>
            {t('workshop.positive', {
              count: (info.votesUp + info.votesDown).toLocaleString(locale),
            })}
          </div>
        )}
      </header>
      <div className="workshop-columns">
        <div>
          <Gallery item={item} />
          <div className="workshop-acquire">
            <strong>{t(external ? 'workshop.tab' : 'workshop.download')}</strong>
            {action(item)}
          </div>
          {actionError && <p role="alert">{actionError}</p>}
        </div>
        <aside className="workshop-info">
          <h3>{t('workshop.info')}</h3>
          {item.tags.length > 0 && (
            <div className="workshop-tags">
              {item.tags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>
          )}
          <dl>
            {info?.ownerId && (
              <>
                <dt>{t('workshop.author')}</dt>
                <dd className="selectable">{info.ownerId}</dd>
              </>
            )}
            {!!info?.size && (
              <>
                <dt>{t('workshop.size')}</dt>
                <dd>
                  {(info.size / 1048576).toLocaleString(locale, { maximumFractionDigits: 2 })} MiB
                </dd>
              </>
            )}
            {!!info?.created && (
              <>
                <dt>{t('workshop.created')}</dt>
                <dd>{date(info.created)}</dd>
              </>
            )}
            {!!item.updated && (
              <>
                <dt>{t('workshop.modified')}</dt>
                <dd>{date(item.updated)}</dd>
              </>
            )}
          </dl>
          {stats.some(([, value]) => value != null) && (
            <dl className="workshop-stats">
              {stats.map(
                ([label, value]) =>
                  value != null && (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value.toLocaleString(locale)}</dd>
                    </div>
                  ),
              )}
            </dl>
          )}
          {loading && <span role="status">{t('common.loading')}</span>}
          {failed && (
            <div role="alert">
              {t('workshop.detailFailed')}{' '}
              <Btn
                size="sm"
                onClick={() => {
                  setFailed(false)
                  setLoading(true)
                  setAttempt((n) => n + 1)
                }}
              >
                <RefreshIcon />
                {t('workshop.retry')}
              </Btn>
            </div>
          )}
          {external && <p>{t('workshop.unavailable')}</p>}
          {!!info?.children.length && (
            <section className="workshop-related">
              <h3>{t('workshop.required')}</h3>
              {info.children.map((id) => (
                <Btn size="sm" key={id} onClick={() => openItem(id)}>
                  <Icon name="brand-steam" />
                  {id}
                </Btn>
              ))}
            </section>
          )}
        </aside>
      </div>
      <section className="workshop-copy">
        <h3>{t('workshop.description')}</h3>
        <div className="workshop-description selectable">
          {item.description ? description(item.description) : t('workshop.noDescription')}
        </div>
      </section>
      <footer className="workshop-community">
        <span>{t('workshop.community')}</span>
        <Btn onClick={() => openItem(item.id)}>
          <Icon name="brand-steam" />
          {t('workshop.open')}
        </Btn>
      </footer>
    </article>
  )
}
