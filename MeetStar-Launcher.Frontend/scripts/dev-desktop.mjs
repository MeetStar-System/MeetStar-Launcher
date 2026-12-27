import { spawn } from 'node:child_process'
import { info } from 'node:console'
import { once } from 'node:events'
import { createServer as createTcpServer } from 'node:net'
import { constants } from 'node:os'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

async function isPortInUse(port, host) {
  const probe = createTcpServer()
  try {
    probe.listen(port, host)
    await once(probe, 'listening')
  } catch (error) {
    if (error.code === 'EADDRINUSE') return true
    if (host === '::1' && ['EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes(error.code)) return false
    throw error
  }
  probe.close()
  await once(probe, 'close')
  return false
}

// 根目录和前端目录共用入口，Vite 从前端目录解析配置与缓存路径。
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const startedAt = performance.now()
const platform = { win32: 'Windows', darwin: 'macOS' }[process.platform] ?? process.platform
info(`\n  MeetStar Launcher  •  ${platform} ${process.arch}  •  桌面开发\n`)

function reportExit(status) {
  const seconds = ((performance.now() - startedAt) / 1000).toFixed(2)
  info(`\n  MeetStar Launcher  •  ${status}  •  运行 ${seconds}s\n`)
}

let port = 5173
// Windows 上通配地址可以与单独绑定的回环地址共用端口，需分别探测。
while ((await isPortInUse(port, '127.0.0.1')) || (await isPortInUse(port, '::1'))) {
  info(`  • Vite   端口 ${port} 已占用，尝试 ${port + 1}`)
  port += 1
  if (port > 65535) throw new Error('从 5173 起已无可用开发端口')
}

const tauriDir = fileURLToPath(new URL('../../src-tauri/', import.meta.url))
const server = await createServer({
  cacheDir: `node_modules/.vite-desktop-${port}`,
  server: { port, strictPort: false },
})

try {
  await server.listen()
  const devUrl = server.resolvedUrls?.local[0]
  if (!devUrl) throw new Error('Vite 未提供本地开发地址')
  info(`  • Vite   ${devUrl}`)
  info('  • Tauri  正在启动 Rust 宿主，按 Ctrl+C 停止\n')

  // Vite 已监听选中的端口，Tauri 复用该服务以避免再次绑定端口。
  const config = JSON.stringify({ build: { devUrl, beforeDevCommand: null } })
  const tauri = spawn('cargo', ['tauri', 'dev', '--config', config, ...process.argv.slice(2)], {
    cwd: tauriDir,
    stdio: 'inherit',
  })
  // 终端同时向前台进程组发送 Ctrl+C，保留中断退出码。
  process.once('SIGINT', () => {
    reportExit('已中断')
    process.exit(130)
  })
  const [code, signal] = await once(tauri, 'exit')
  process.exitCode = code ?? 128 + constants.signals[signal]
  reportExit(signal ?? (code === 0 ? '已结束' : `退出码 ${code}`))
} finally {
  await server.close()
}
