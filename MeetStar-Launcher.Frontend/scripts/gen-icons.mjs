/**
 * 从 @iconify-json/tabler 的全量图标集中抽取项目用到的子集，
 * 生成 src/assets/icons-tabler.json（几十 KB），供 @iconify/vue 离线注册。
 *
 * 新增图标：把名字（tabler 集内，不含前缀）加进 ICONS 再跑 `node scripts/gen-icons.mjs`。
 */
import fs from 'node:fs'
import path from 'node:path'

const ICONS = [
  // 全部实际调用点用到的图标（纯 Iconify，无 sprite 依赖）
  'x',
  'user',
  'mail',
  'lock',
  'eye',
  'eye-off',
  'brand-steam',
  'link',
  'link-off',
  'brand-github',
  'brand-bilibili',
  'message-report',
  'adjustments-horizontal',
  'logout',
  'folder',
  'pencil',
  'dots',
  'plus',
  'arrow-up',
  'arrow-down',
  'chevron-left',
  'search',
  'grip-vertical',
  'file-import',
  'file-export',
  'file-zip',
  'copy',
  'history',
  'git-compare',
  'checklist',
  'external-link',

  'player-play-filled',
  'player-pause',
  'download',
  'chevron-right',
  'trash',
  'terminal-2',
  'sun-filled',
  'moon-filled',
  'shield',
  'device-gamepad-2',
  'refresh',
  'radar-2',
  'settings',
  'layout-sidebar',
  'layout-grid',
  'home',
  'palette',
  'rocket',
  'info-circle',
  'file-text',
  'world',
  'photo',
  'check',
  'puzzle',
  'blocks',
  'cloud',
  'package',
  'device-floppy',
  'power',
]

const src = JSON.parse(
  fs.readFileSync(
    path.join(import.meta.dirname, '../node_modules/@iconify-json/tabler/icons.json'),
    'utf8',
  ),
)

const out = {
  prefix: src.prefix,
  // 图标默认走 currentColor，不引入集里多余的宽高
  width: src.width,
  height: src.height,
  icons: {},
  aliases: {},
}

const missing = []
for (const name of ICONS) {
  if (src.icons[name]) {
    out.icons[name] = { body: src.icons[name].body }
  } else if (src.aliases?.[name]) {
    out.aliases[name] = src.aliases[name]
  } else {
    missing.push(name)
  }
}

if (missing.length > 0) {
  console.error('图标集中不存在：', missing.join(', '))
  process.exit(1)
}

const target = path.join(import.meta.dirname, '../src/assets/icons-tabler.json')
fs.mkdirSync(path.dirname(target), { recursive: true })
fs.writeFileSync(target, JSON.stringify(out))
console.log(`生成 ${target}（${ICONS.length - missing.length} 个图标）`)
