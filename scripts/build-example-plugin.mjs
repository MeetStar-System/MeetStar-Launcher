/**
 * 生成示例 WASI 插件的 plugin.wasm 与 .mslplugin 包。
 *
 * 用 Node 直接拼 WebAssembly 二进制，不依赖 rustup 的 wasm32-wasip1 目标：
 * 本机若装了该目标，可改用 scripts/example-plugin/src/lib.rs 的 Rust 源码，
 * 产物形状与本脚本一致。CLI 用法：node scripts/build-example-plugin.mjs
 *
 * 模块导出 memory 与 on_load / on_event / on_command，导入
 * wasi_snapshot_preview1.proc_exit 与 env.host_log / env.host_bus_publish，
 * 用来验证宿主 WASI linker 与宿主函数结果回传两条链路。
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = join(__dirname, '..')
const srcDir = join(root, 'scripts', 'example-plugin')
const fixtureDir = join(root, 'src-tauri', 'tests', 'fixtures')
const sampleSrcDir = join(fixtureDir, 'sample-plugin-src')

// ---------- WASM 二进制拼装 ----------

const uleb = (value) => {
  const bytes = []
  let n = value
  do {
    let byte = n & 0x7f
    n >>>= 7
    if (n !== 0) byte |= 0x80
    bytes.push(byte)
  } while (n !== 0)
  return bytes
}

const sleb = (value) => {
  const bytes = []
  let n = value
  let more = true
  while (more) {
    let byte = n & 0x7f
    n >>= 7
    if ((n === 0 && (byte & 0x40) === 0) || (n === -1 && (byte & 0x40) !== 0)) {
      more = false
    } else {
      byte |= 0x80
    }
    bytes.push(byte)
  }
  return bytes
}

const section = (id, payload) => [id, ...uleb(payload.length), ...payload]
const vec = (items) => [...uleb(items.length), ...items.flat()]
const str = (text) => [...uleb(Buffer.byteLength(text)), ...Buffer.from(text, 'utf8')]
const limits = (min) => [0x00, ...uleb(min)]

// 类型段：(i32,i32)->i32 用于全部导出与宿主函数；(i32)->() 用于 WASI proc_exit。
const funcType = [0x60, ...vec([[0x7f], [0x7f]]), ...vec([[0x7f]])]
const exitType = [0x60, ...vec([[0x7f]]), ...vec([])]
const typeSection = section(1, vec([funcType, exitType]))

// 导入段：WASI proc_exit + env.host_log + env.host_bus_publish。
const imports = [
  [...str('wasi_snapshot_preview1'), ...str('proc_exit'), 0x00, ...uleb(1)],
  [...str('env'), ...str('host_log'), 0x00, ...uleb(0)],
  [...str('env'), ...str('host_bus_publish'), 0x00, ...uleb(0)],
]
const importSection = section(2, vec(imports))

// 函数段：三个导出函数都用 type 0。
const functionSection = section(3, vec([[0], [0], [0]]))

// 内存段：至少 2 页，宿主写参数与结果都在这块线性内存里。
const memorySection = section(5, vec([limits(2)]))

// 导出段：memory、on_load、on_event、on_command。
// 三个导入占函数索引 0..2，三个自定义函数从索引 3 开始。
const exports = [
  [...str('memory'), 0x02, ...uleb(0)],
  [...str('on_load'), 0x00, ...uleb(3)],
  [...str('on_event'), 0x00, ...uleb(4)],
  [...str('on_command'), 0x00, ...uleb(5)],
]
const exportSection = section(7, vec(exports))

// 代码段：每个函数体都是「i32.const 0; end」，返回 0 表示成功。
// 函数体 = 局部声明 vec（0 项） + 指令 + end；每个 code entry 自带长度前缀。
const body = [...vec([]), 0x41, ...sleb(0), 0x0b]
const codeEntry = [...uleb(body.length), ...body]
const codeSection = section(10, vec([codeEntry, codeEntry, codeEntry]))

const wasm = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  ...typeSection,
  ...importSection,
  ...functionSection,
  ...memorySection,
  ...exportSection,
  ...codeSection,
])

// ---------- 插件清单与 zip 容器 ----------

const manifest = {
  id: 'com.example.sample',
  name: '示例插件',
  version: '1.0.0',
  minLauncherVersion: '0.0.0',
  entry: { wasm: 'plugin.wasm' },
  permissions: [
    'network:fetch',
    'clipboard:read',
    'filesystem:read',
    'filesystem:write',
    'bus:subscribe',
    'bus:publish',
    'log:write',
  ],
  dependencies: [{ id: 'com.example.core', version: '^1.0.0', optional: true }],
  subscribes: ['apps.changed', 'plugin.installed'],
}
const manifestJson = JSON.stringify(manifest, null, 2)

// ---------- 最小 zip 写入器（store，无压缩） ----------

const crcTable = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c >>> 0
  }
  return table
})()

const crc32 = (buffer) => {
  let c = 0xffffffff
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const dosTime = 0
const dosDate = 0x0021 // 1980-01-01

const zipEntry = (name, data) => {
  const nameBuffer = Buffer.from(name, 'utf8')
  const crc = crc32(data)
  const local = Buffer.alloc(30 + nameBuffer.length)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(0, 6)
  local.writeUInt16LE(0, 8) // store
  local.writeUInt16LE(dosTime, 10)
  local.writeUInt16LE(dosDate, 12)
  local.writeUInt32LE(crc, 14)
  local.writeUInt32LE(data.length, 18)
  local.writeUInt32LE(data.length, 22)
  local.writeUInt16LE(nameBuffer.length, 26)
  local.writeUInt16LE(0, 28)
  nameBuffer.copy(local, 30)
  return { local, nameBuffer, crc, size: data.length }
}

const buildZip = (entries) => {
  const parts = []
  const central = []
  let offset = 0
  for (const [name, data] of entries) {
    const entry = zipEntry(name, Buffer.from(data))
    parts.push(entry.local, Buffer.from(data))
    const cd = Buffer.alloc(46 + entry.nameBuffer.length)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(0, 8)
    cd.writeUInt16LE(0, 10)
    cd.writeUInt16LE(dosTime, 12)
    cd.writeUInt16LE(dosDate, 14)
    cd.writeUInt32LE(entry.crc, 16)
    cd.writeUInt32LE(entry.size, 20)
    cd.writeUInt32LE(entry.size, 24)
    cd.writeUInt16LE(entry.nameBuffer.length, 28)
    cd.writeUInt16LE(0, 30)
    cd.writeUInt16LE(0, 32)
    cd.writeUInt16LE(0, 34)
    cd.writeUInt16LE(0, 36)
    cd.writeUInt32LE(0, 38)
    cd.writeUInt32LE(offset, 42)
    entry.nameBuffer.copy(cd, 46)
    central.push(cd)
    offset += entry.local.length + entry.size
  }
  const centralSize = central.reduce((sum, item) => sum + item.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)
  return Buffer.concat([...parts, ...central, end])
}

// ---------- 启停示例 ----------

function writeToggleDemo() {
  const demoManifest = {
    id: 'com.example.toggle-demo',
    name: '插件启停示例 / Plugin Toggle Demo',
    version: '1.0.0',
    minLauncherVersion: '0.1.0',
    entry: { wasm: 'plugin.wasm' },
    permissions: ['bus:subscribe', 'log:write'],
    dependencies: [],
    subscribes: ['appearance.changed'],
  }
  const messages = ['toggle-demo: appearance.changed', 'toggle-demo: on_command'].map(
    (message) => Buffer.from(JSON.stringify({ message })),
  )
  const offsets = [1024, 2048]
  const dataSegments = messages.map((message, index) => [
    0x00, 0x41, ...sleb(offsets[index]), 0x0b, ...uleb(message.length), ...message,
  ])
  const logEntries = messages.map((message, index) => {
    const logBody = [
      0x00,                          // 无局部变量
      0x41, ...sleb(offsets[index]), // i32.const：消息起点
      0x41, ...sleb(message.length), // i32.const：消息长度
      0x10, 0x00,                   // call env.host_log，返回宿主返回码
      0x0b,
    ]
    return [...uleb(logBody.length), ...logBody]
  })
  const demoExports = [exports[0], ...['on_load', 'on_event', 'on_command'].map((name, index) => [
    ...str(name), 0x00, ...uleb(index + 1),
  ])]
  const demoWasm = Buffer.from([
    ...wasm.subarray(0, 8),
    ...section(1, vec([funcType])),
    ...section(2, vec([imports[1]])),
    ...functionSection,
    ...memorySection,
    ...section(7, vec(demoExports)),
    ...section(10, vec([codeEntry, ...logEntries])),
    ...section(11, vec(dataSegments)),
  ])
  if (!WebAssembly.validate(demoWasm)) throw new Error('启停示例 WASM 无效')
  const output = join(root, 'out')
  mkdirSync(output, { recursive: true })
  const packagePath = join(output, 'toggle-demo.mslplugin')
  writeFileSync(packagePath, buildZip([
    ['manifest.json', Buffer.from(JSON.stringify(demoManifest, null, 2))],
    ['plugin.wasm', demoWasm],
  ]))
  console.log(`启停示例插件已生成：${packagePath}`)
}

// ---------- 写出 ----------

if (process.argv.includes('--toggle-demo')) {
  writeToggleDemo()
} else {
  mkdirSync(srcDir, { recursive: true })
  mkdirSync(join(srcDir, 'src'), { recursive: true })
  mkdirSync(sampleSrcDir, { recursive: true })
  mkdirSync(join(sampleSrcDir, 'assets'), { recursive: true })
  mkdirSync(fixtureDir, { recursive: true })

  writeFileSync(join(srcDir, 'README.md'), [
    '# 示例插件',
    '',
    '本目录的 Rust 源码是 `wasm32-wasip1` 插件的写法示例，导出 `on_load` /',
    '`on_event` / `on_command`，经 `env.host_*` 调用宿主能力。',
    '',
    '构建：',
    '',
    '```bash',
    'rustup target add wasm32-wasip1   # 本机未安装时；该命令需联网',
    'cargo build --target wasm32-wasip1 --release --manifest-path scripts/example-plugin/Cargo.toml',
    'node scripts/build-example-plugin.mjs   # 不依赖目标平台，直接产出同名二进制与 .mslplugin',
    '```',
    '',
    '产物 `plugin.wasm` 与 `manifest.json` 打包为 zip 即 `.mslplugin`。',
    '',
  ].join('\n'))

  writeFileSync(join(srcDir, 'Cargo.toml'), [
    '[package]',
    'name = "msl-example-plugin"',
    'version = "1.0.0"',
    'edition = "2021"',
    '',
    '[lib]',
    'crate-type = ["cdylib"]',
    '',
    '[profile.release]',
    'opt-level = "s"',
    'lto = true',
    '',
  ].join('\n'))

  writeFileSync(join(srcDir, 'src', 'lib.rs'), [
    '//! 示例 WASI 插件：三个导出函数都返回 0，宿主函数以 ABI 约定声明。',
    '',
    '#[link(wasm_import_module = "env")]',
    'unsafe extern "C" {',
    '    fn host_log(ptr: i32, len: i32) -> i32;',
    '    fn host_bus_publish(ptr: i32, len: i32) -> i32;',
    '    fn host_file_read(ptr: i32, len: i32) -> i32;',
    '}',
    '',
    '/// 安装完成时调用；返回值 0 表示成功。',
    '#[no_mangle]',
    'pub extern "C" fn on_load(_ptr: i32, _len: i32) -> i32 { 0 }',
    '',
    '/// 收到订阅事件时调用；参数 JSON 含 topic / source / payload。',
    '#[no_mangle]',
    'pub extern "C" fn on_event(_ptr: i32, _len: i32) -> i32 { 0 }',
    '',
    '/// 前端 plugin_invoke 调用 on_command 时进入这里。',
    '#[no_mangle]',
    'pub extern "C" fn on_command(ptr: i32, len: i32) -> i32 {',
    '    unsafe { host_bus_publish(ptr, len) }',
    '}',
    '',
  ].join('\n'))

  const wasmBuffer = Buffer.from(wasm)
  const manifestBuffer = Buffer.from(manifestJson, 'utf8')
  const assetBuffer = Buffer.from('示例插件附带资源\n', 'utf8')
  const packageBuffer = buildZip([
    ['manifest.json', manifestBuffer],
    ['plugin.wasm', wasmBuffer],
    ['assets/readme.txt', assetBuffer],
  ])

  writeFileSync(join(sampleSrcDir, 'manifest.json'), manifestBuffer)
  writeFileSync(join(sampleSrcDir, 'plugin.wasm'), wasmBuffer)
  writeFileSync(join(sampleSrcDir, 'assets', 'readme.txt'), assetBuffer)
  writeFileSync(join(fixtureDir, 'sample.mslplugin'), packageBuffer)

  console.log(`示例插件已生成：${packageBuffer.length} 字节，WASM ${wasmBuffer.length} 字节`)
}
