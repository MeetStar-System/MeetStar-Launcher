import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer as createTcpServer } from 'node:net'
import { constants } from 'node:os'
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

let port = 5173
// Windows 上通配地址可以与单独绑定的回环地址共用端口，需分别探测。
while ((await isPortInUse(port, '127.0.0.1')) || (await isPortInUse(port, '::1'))) {
  console.info(`端口 ${port} 已占用，尝试 ${port + 1}`)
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
  server.printUrls()

  // Vite 已监听选中的端口，Tauri 复用该服务以避免再次绑定端口。
  const config = JSON.stringify({ build: { devUrl, beforeDevCommand: null } })
  const tauri = spawn('cargo', ['tauri', 'dev', '--config', config, ...process.argv.slice(2)], {
    cwd: tauriDir,
    stdio: 'inherit',
  })
  const [code, signal] = await once(tauri, 'exit')
  process.exitCode = code ?? 128 + constants.signals[signal]
} finally {
  await server.close()
}
