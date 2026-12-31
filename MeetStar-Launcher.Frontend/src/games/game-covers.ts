/**
 * 游戏封面：由 scripts/prepare-covers.ps1 从设计稿生成，文件名是标题的 slug。
 * slug 规则必须与生成脚本一致（小写、非字母数字折成 -），否则匹配不上。
 * 没封面的游戏退回首字母徽标，调用方拿到 null 自己处理。
 */
const files = import.meta.glob('../assets/covers/*.jpg', {
  eager: true,
  query: '?url&no-inline',
  import: 'default',
}) as Record<string, string>

const covers = new Map<string, string>()
for (const [path, url] of Object.entries(files)) {
  covers.set(path.slice(path.lastIndexOf('/') + 1, -'.jpg'.length), url)
}

export function coverSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** 封面地址；目录里没有这张图时返回 null */
export function coverFor(title: string): string | null {
  const exact = covers.get(coverSlug(title))
  if (exact) return exact

  // Steam 的显示名常带版本后缀（"Hearts of Iron IV: Cadet Edition"），再按主标题试一次
  const base = title.split(':')[0]
  return base === title ? null : (covers.get(coverSlug(base)) ?? null)
}

export const coverCount = covers.size
