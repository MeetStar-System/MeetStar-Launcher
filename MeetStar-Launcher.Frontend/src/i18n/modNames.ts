import type { AppLocale } from './index'

// 工坊 ID 跨游戏唯一。显示名不参与依赖匹配、配置写入或整合包序列化。
const names: Record<string, Record<AppLocale, string>> = {
  'builtin:HardMode': { 'zh-CN': '困难模式', 'en-US': 'Hard Mode' },
  'builtin:UnlimitedMoney': { 'zh-CN': '无限金钱', 'en-US': 'Unlimited Money' },
  'builtin:UnlimitedOilAndOre': { 'zh-CN': '无限石油与矿石', 'en-US': 'Unlimited Oil and Ore' },
  'builtin:UnlimitedSoil': { 'zh-CN': '无限土壤', 'en-US': 'Unlimited Soil' },
  'builtin:UnlockAll': { 'zh-CN': '全部解锁', 'en-US': 'Unlock All' },
  'steam:1619685021': { 'zh-CN': '自由移动（Move It）', 'en-US': 'Move It' },
  'steam:1637663252': {
    'zh-CN': '交通管理器：总统版（TM:PE）',
    'en-US': 'Traffic Manager: President Edition (TM:PE)',
  },
  'steam:2858591409': {
    'zh-CN': '加载界面优化重制版（LSMR）',
    'en-US': 'Loading Screen Mod Revisited',
  },
  'steam:2101551127': { 'zh-CN': '建筑重新着色（Repaint）', 'en-US': 'Repaint' },
  'steam:2438003901': {
    'zh-CN': '新秩序：欧洲末日（TNO）',
    'en-US': 'The New Order: Last Days of Europe',
  },
  'steam:2243912940': {
    'zh-CN': '新秩序：欧洲末日（TNO 汉化包）',
    'en-US': 'The New Order: Last Days of Europe (Chinese Translation)',
  },
  'steam:1521695605': { 'zh-CN': '德皇归来（Kaiserreich）', 'en-US': 'Kaiserreich' },
  'steam:820260968': { 'zh-CN': '通往五六之路（RT56）', 'en-US': 'The Road to 56' },
  'steam:2777392649': { 'zh-CN': '千禧黎明（MD）', 'en-US': 'Millennium Dawn: A Modern Day Mod' },
  'steam:684459310': { 'zh-CN': '伏尔泰的噩梦', 'en-US': "Voltaire's Nightmare" },
  'steam:1385440355': {
    'zh-CN': '安本纳尔：奇幻全面转化',
    'en-US': 'Anbennar: A Fantasy Total Conversion',
  },
  'steam:2016264376': {
    'zh-CN': '万国博览会（The Great Exhibition）',
    'en-US': 'The Great Exhibition',
  },
  'steam:217416366': { 'zh-CN': '延长时间线（ET）', 'en-US': 'Extended Timeline' },
  'steam:2164202838': { 'zh-CN': '欧陆扩展（Europa Expanded）', 'en-US': 'Europa Expanded' },
  'steam:1121692237': {
    'zh-CN': '巨型结构工程与更多（Gigastructures）',
    'en-US': 'Gigastructural Engineering & More',
  },
  'steam:1623423360': { 'zh-CN': '动态界面重制（UIOD）', 'en-US': 'UI Overhaul Dynamic' },
  'steam:1419304439': { 'zh-CN': '远古科技宝库（ACOT）', 'en-US': 'Ancient Cache of Technologies' },
}

/** 有匹配译名时用于界面展示，未登记或无 ID 时保留原始名称。 */
export function modDisplayName(
  id: string | null | undefined,
  original: string,
  locale: AppLocale,
): string {
  return id ? (names[id]?.[locale] ?? original) : original
}

/** 搜索同时覆盖作者原名、中英文别名和稳定 ID。 */
export function modSearchText(id: string | null | undefined, original: string): string {
  const item = id ? names[id] : undefined
  return [original, id, item?.['zh-CN'], item?.['en-US']].join(' ').toLowerCase()
}
