import { useTypeChars } from '../../motion'

/** 首页一言和小贴士沿用副标题的逐字显现动效。 */
export default function HomeTypedText({
  text,
  className,
  lang,
  title,
  isSlow,
}: {
  text: string
  className: string
  lang?: string
  title?: string
  isSlow?: boolean
}) {
  const ref = useTypeChars(text, isSlow)
  return (
    <p ref={ref} className={className} lang={lang} title={title}>
      {Array.from(text).map((char, index) => (
        <span key={index} data-char>
          {char}
        </span>
      ))}
    </p>
  )
}
