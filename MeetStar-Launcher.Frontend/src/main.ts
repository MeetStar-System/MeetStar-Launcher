import { createApp } from 'vue'
import { addCollection } from '@iconify/vue'
import tablerSubset from './assets/icons-tabler.json'
import './styles/tailwind.css'
import './styles/main.css'
import App from './App.vue'
import { installMockHost } from './api/mock'
import { i18n } from './i18n'

// Tabler 图标子集离线注册：运行时不请求 Iconify API，桌面端断网也能显示
addCollection(tablerSubset)

// 开发辅助：vite dev server 下加 ?mock=1，用内存假数据顶替 WebView2 宿主，
// 让 invoke 链路在普通浏览器里完整跑通（发行构建里这段被摇掉）。
if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('mock')) {
  installMockHost()
  console.warn('[mock] 已启用前端 mock 宿主，数据仅存在内存中')
}

// 主题在 index.html 里先写到 <html data-theme>：默认白天，
// 用户切换过深色时按 localStorage 恢复，避免首帧闪一下亮色。
createApp(App).use(i18n).mount('#app')
