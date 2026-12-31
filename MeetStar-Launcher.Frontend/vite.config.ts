import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { existsSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolveReleaseChannel } from './src/releaseChannel.ts'

// 版本戳优先。没有版本戳时使用 Tauri 版本，开发渠道追加 -dev。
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

const tauriConfigPath = fileURLToPath(new URL('../src-tauri/tauri.conf.json', import.meta.url))
const packageVersion = (JSON.parse(readFileSync(tauriConfigPath, 'utf8')) as { version: string })
  .version

function checkoutStamp(): VersionStamp {
  if (!existsSync(new URL('../.git', import.meta.url))) return {}
  const cwd = fileURLToPath(new URL('..', import.meta.url))
  const git = (args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    const [commit, commitDate] = git(['log', '-1', '--format=%H%n%cI']).split(/\r?\n/)
    return { commit, commitDate, dirty: git(['status', '--porcelain']).length > 0 }
  } catch {
    // 源码包可以不带 Git，沿用发布时附带的版本戳。
    return {}
  }
}

const checkout = checkoutStamp()
const versionStamp =
  checkout.commit && stamp.commit && !checkout.commit.startsWith(stamp.commit)
    ? undefined
    : stamp.version
const appCommit = checkout.commit?.slice(0, 7) ?? stamp.commit ?? 'unknown'
const appCommitDate = checkout.commitDate ?? stamp.commitDate ?? ''
const appDirty = checkout.dirty ?? stamp.dirty ?? true

export default defineConfig(({ command }) => {
  const channel = resolveReleaseChannel(process.env.MSL_RELEASE_CHANNEL, command === 'serve')
  const version =
    versionStamp ?? (channel === 'development' ? `${packageVersion}-dev` : packageVersion)
  return {
    plugins: [react(), tailwindcss()],
    define: {
      __APP_VERSION__: JSON.stringify(version),
      __APP_COMMIT__: JSON.stringify(appCommit),
      __APP_COMMIT_DATE__: JSON.stringify(appCommitDate),
      __APP_DIRTY__: JSON.stringify(appDirty),
      __APP_RELEASE_CHANNEL__: JSON.stringify(channel),
      // 打包时刻，用来看「这个 exe 是什么时候构建的」，与 commit 日期区分
      __APP_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    },
    server: {
      // 与 Tauri 宿主的开发模式导航地址保持一致
      port: 5173,
      strictPort: true,
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      // 宿主的 cover_get 按标题读取同一份封面，路径需与 slug 对应。
      rolldownOptions: {
        output: {
          assetFileNames: ({ originalFileNames }) =>
            originalFileNames.some((path) => path.replaceAll('\\', '/').includes('assets/covers/'))
              ? 'assets/covers/[name][extname]'
              : 'assets/[name]-[hash][extname]',
        },
      },
    },
    test: {
      environment: 'jsdom',
      include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    },
  }
})
