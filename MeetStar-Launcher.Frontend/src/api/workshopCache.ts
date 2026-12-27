const lifetime = 5 * 60 * 1000

/** 工坊会话缓存。按最近访问顺序淘汰，合并在途读取，失败后允许立即重试。 */
export class WorkshopCache<T> {
  private readonly entries = new Map<
    string,
    { value: T | Promise<T>; expires: number; weight: number }
  >()
  private weight = 0
  constructor(
    private readonly capacity: number,
    private readonly measure: (value: T) => number = () => 1,
  ) {}

  /** 手动刷新时移除旧快照。已在途的结果仍交给原调用者，不回填新条目。 */
  remove(key: string): void {
    this.weight -= this.entries.get(key)?.weight ?? 0
    this.entries.delete(key)
  }

  /** 命中时同步返回快照，首次读取返回请求，错误透传给页面。 */
  read(key: string, load: () => Promise<T>): T | Promise<T> {
    const hit = this.entries.get(key)
    if (hit && hit.expires > Date.now()) {
      this.entries.delete(key)
      this.entries.set(key, hit)
      return hit.value
    }
    this.remove(key)
    const pending = load().then(
      (value) => {
        const entry = this.entries.get(key)
        if (entry?.value === pending) {
          entry.value = value
          entry.expires = Date.now() + lifetime
          entry.weight = this.measure(value)
          this.weight += entry.weight
          for (const [oldest, item] of this.entries) {
            if (this.weight <= this.capacity) break
            if (item.weight) this.remove(oldest)
          }
        }
        return value
      },
      (error) => {
        if (this.entries.get(key)?.value === pending) this.remove(key)
        throw error
      },
    )
    this.entries.set(key, { value: pending, expires: Infinity, weight: 0 })
    return pending
  }
}
