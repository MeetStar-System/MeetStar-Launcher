/**
 * 国家/地区选择项的来源。
 *
 * 只保留 ISO 3166-1 alpha-2 国家码清单，名称交给 `Intl.DisplayNames` 按当前语言生成——
 * 手写 250 条中文名等于自己维护一份过期翻译，还会把英文界面钉死在中文上。
 * 排序用 `Intl.Collator`，中文按拼音、英文按字母，不需要另存一份排序键。
 *
 * value 必须是两位国家码：Paradox 注册接口按码收（见 contracts/README.md 的 account.signUp）。
 */

const REGION_CODES = (
  'AL DZ AF AR AE AW OM AZ EG ET IE EE AD AO AI AG AT AX AU BB PG BS PK PY PS BH PA BR BY BM ' +
  'BG MP MK BJ BE IS PR PL BA BO BZ BW BQ BT BF BI BV KP GQ DK DE TL TG DO DM RU EC ER FR FO PF ' +
  'GF TF MF VA PH FJ FI CV FK GM CG CD CO CR GD GL GE GG CU GP GU GY KZ HT KR NL HM ME HN KI DJ ' +
  'KG GN GW CA GH GA KH CZ ZW CM QA KY CC KM XK CI KW HR KE CK CW LV LS LA LB LT LR LY LI RE LU ' +
  'RW RO MG IM MV MT MW MY ML MH MQ YT MU MR US UM AS VI MN MS BD PE FM MM MD MA MC MZ MX NA ZA ' +
  'AQ GS SS NR NI NP NE NG NU NO NF PW PN PT JP SE CH SV WS RS SL SN CY SC SA BL CX ST SH KN LC ' +
  'SX SM PM VC LK SK SI SJ SZ SD SR SB SO TJ TH TZ TO TC TT TN TV TR TM TK WF VU GT VE BN UG UA ' +
  'UY UZ ES EH GR SG NC NZ HU SY JM AM YE IQ IR IL IT IN ID GB VG IO JO VN ZM JE TD GI CL CF CN ' +
  'MO TW HK'
).split(' ')

export type CountryOption = { value: string; label: string }

/** 按给定语言（`zh-CN` / `en-US`）生成排好序的国家/地区选择项 */
export function countryOptions(locale: string): CountryOption[] {
  const names = new Intl.DisplayNames([locale], { type: 'region' })
  const collator = new Intl.Collator(locale)
  return REGION_CODES.map((value) => ({ value, label: names.of(value) ?? value })).sort((a, b) =>
    collator.compare(a.label, b.label),
  )
}
