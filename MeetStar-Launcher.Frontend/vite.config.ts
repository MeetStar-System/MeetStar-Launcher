import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import vueDevTools from 'vite-plugin-vue-devtools'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// 版本信息由仓库根的 scripts/version.ps1 从 GitVersion 生成到 ../build/version.json。
// 前端是独立仓库，单独检出时没有这个文件：此时退回开发占位值，界面靠「开发构建」标记
// 区分，而不是伪装成某个发布版本。
interface VersionStamp {
  version?: string
  commit?: string
  commitDate?: string
  dirty?: boolean
}

const stampPath = fileURLToPath(new URL('../build/version.json', import.meta.url))
// 生成脚本在不同 PowerShell 版本下可能写出带 BOM 的文件，JSON.parse 会因此失败
const stamp: VersionStamp = existsSync(stampPath)
  ? (JSON.parse(readFileSync(stampPath, 'utf8').replace(/^\uFEFF/, '')) as VersionStamp)
  : {}

const appVersion = stamp.version ?? '0.0.0-dev'
const appCommit = stamp.commit ?? 'unknown'
const appCommitDate = stamp.commitDate ?? ''
const appDirty = stamp.dirty ?? true

export default defineConfig(({ command }) => ({
  plugins: [
    vue(),
    tailwindcss(),
    // 组件树/状态检查面板只存在于 dev server；构建时注册会往产物里塞调试代码
    ...(command === 'serve' && !process.env.VITEST ? [vueDevTools()] : []),
  ],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_COMMIT__: JSON.stringify(appCommit),
    __APP_COMMIT_DATE__: JSON.stringify(appCommitDate),
    __APP_DIRTY__: JSON.stringify(appDirty),
    // 打包时刻，用来看「这个 exe 是什么时候构建的」，与 commit 日期区分
    __APP_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  server: {
    // 与 WinForms 宿主的开发模式导航地址保持一致
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
  },
}))
