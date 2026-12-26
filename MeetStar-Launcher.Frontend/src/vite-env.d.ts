/// <reference types="vite/client" />

// 构建信息与发布渠道由 vite.config.ts 注入，打包后以字面量读取。
declare const __APP_VERSION__: string
declare const __APP_COMMIT__: string
declare const __APP_COMMIT_DATE__: string
declare const __APP_DIRTY__: boolean
declare const __APP_BUILD_TIME__: string
declare const __APP_RELEASE_CHANNEL__: import('./releaseChannel').ReleaseChannel
