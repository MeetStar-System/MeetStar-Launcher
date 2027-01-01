import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { addCollection } from '@iconify/react'
import tablerSubset from './assets/icons-tabler.json'
import './styles/tailwind.css'
import './styles/main.css'
import App from './App'
import { restoreMotionSpeed } from './motion'
import { installMockHost } from './api/mock'

// Tabler 图标子集离线注册：运行时不请求 Iconify API，行面断网也能显示
addCollection(tablerSubset)

// 开发辅助：vite dev server 下加 ?mock=1，用内存假数据替换 Tauri 宿主，
// 让 invoke 链路在普通浏览器里完整跑通（发行构建里这段被摇掉）。
if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('mock')) {
  installMockHost()
  console.warn('[mock] 已启用前端 mock 宿主，数据仅存在内存中')
}

// 主题在 index.html 里先写到 <html data-theme>：默认白天，
// 用户切换过深色时按 localStorage 恢复，避免首帧闪一下亮色。
restoreMotionSpeed()
const root = createRoot(document.getElementById('root')!)
if (import.meta.env.DEV && new URLSearchParams(location.search).has('motion-preview')) {
  void import('./pages/settings/MotionPreview').then(({ default: MotionPreview }) => {
    root.render(
      <StrictMode>
        <MotionPreview />
      </StrictMode>,
    )
  })
} else {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
