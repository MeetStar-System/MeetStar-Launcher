/** 按本地整点划分首页问候时段。 */
export function greetingPeriod(hour: number): string {
  if (hour < 5) return 'dawn'
  if (hour < 9) return 'earlyMorning'
  if (hour < 11) return 'morning'
  if (hour < 13) return 'noon'
  if (hour < 17) return 'afternoon'
  if (hour < 19) return 'dusk'
  if (hour < 23) return 'evening'
  return 'lateNight'
}
