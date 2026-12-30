import { useEffect, useState } from 'react'
import { useEnter, useTaglineChars, useTitleChars } from '../../motion'
import { Skeleton } from '../../components/ui/Skeleton'
import { loadGameLogo } from '../../api/bridge'
import { measureLogo } from '../../games/artwork'

interface HomeMarkProps {
  title: string
  tagline: string
  isGame: boolean
  executablePath: string | null
  locale: string
  version: string | null | undefined
}

type GameLogo = { url: string; bounds: NonNullable<ReturnType<typeof measureLogo>> }

/** 展示首页标题与游戏标识，标题图不可用时回退到文字。 */
export default function HomeMark({ executablePath, locale, ...copy }: HomeMarkProps) {
  // 读取完成前保留网格位置，避免先画文字再换成不同高度的标题图。
  const [logo, setLogo] = useState<GameLogo | null | undefined>(executablePath ? undefined : null)
  useEffect(() => {
    if (!executablePath) return
    let cancelled = false
    let url: string | undefined
    async function readLogo(path: string): Promise<GameLogo | null> {
      const file = await loadGameLogo(path, locale)
      if (!file || cancelled) return null
      url = URL.createObjectURL(file)
      const image = new Image()
      image.src = url
      await image.decode()
      if (cancelled) return null
      const bounds = measureLogo(image)
      return bounds ? { url, bounds } : null
    }
    void readLogo(executablePath)
      .catch((error) => {
        if (!cancelled) console.warn('读取游戏标题图失败', error)
        return null
      })
      .then((result) => {
        if (!cancelled) setLogo(result)
      })
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [executablePath, locale])
  if (logo === undefined) return <div className="home-mark" aria-busy="true" />
  return <HomeMarkContent {...copy} logo={logo} />
}

function HomeMarkContent({
  title,
  tagline,
  isGame,
  version,
  logo,
}: Omit<HomeMarkProps, 'executablePath' | 'locale'> & { logo: GameLogo | null }) {
  const titleRef = useTitleChars(title)
  const taglineRef = useTaglineChars(tagline)
  return (
    <div className="home-mark" data-layout-motion={isGame ? '' : undefined}>
      {!isGame && <span className="home-star" aria-hidden="true" />}
      {isGame ? (
        <HomeGameHeading title={title} logo={logo} />
      ) : (
        <h1 ref={titleRef}>{homeTitleCharacters(title)}</h1>
      )}
      <p ref={taglineRef} className="home-tagline">
        {Array.from(tagline).map((char, index) => (
          <span key={index} data-char>
            {char}
          </span>
        ))}
      </p>
      {version === undefined && <Skeleton shape="text" width="74px" />}
      {version && <HomeVersion key={version} version={version} />}
    </div>
  )
}

function homeTitleCharacters(title: string) {
  return Array.from(title).map((char, index) => (
    <span key={index} data-char>
      {char}
    </span>
  ))
}

function HomeGameHeading({ title, logo }: { title: string; logo: GameLogo | null }) {
  const ref = useEnter<HTMLHeadingElement>('homeAction')
  return (
    <h1 ref={ref} className="home-game-heading" aria-label={title}>
      {logo ? (
        <span className="home-game-logo-heading">
          <HomeGameLogo title={title} {...logo} />
        </span>
      ) : (
        title
      )}
    </h1>
  )
}

function HomeGameLogo({
  title,
  url,
  bounds,
}: {
  title: string
  url: string
  bounds: NonNullable<ReturnType<typeof measureLogo>>
}) {
  const { width, height, left, top, visibleWidth, visibleHeight } = bounds
  return (
    <span
      className="home-game-logo"
      style={{
        width: Math.min(280, (118 * visibleWidth) / visibleHeight),
        aspectRatio: `${visibleWidth} / ${visibleHeight}`,
      }}
    >
      <img
        src={url}
        alt={title}
        style={{
          width: `${(100 * width) / visibleWidth}%`,
          height: `${(100 * height) / visibleHeight}%`,
          left: `${(-100 * left) / visibleWidth}%`,
          top: `${(-100 * top) / visibleHeight}%`,
        }}
      />
    </span>
  )
}

function HomeVersion({ version }: { version: string }) {
  const ref = useEnter<HTMLDivElement>('homeAction')
  return (
    <div ref={ref} className="home-version">
      {version}
    </div>
  )
}
