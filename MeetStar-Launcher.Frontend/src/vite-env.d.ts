/// <reference types="vite/client" />

// 版本常量由 vite.config.ts 从 ../build/version.json（scripts/version.ps1 生成）注入。
// 构建产物里是字面量，运行时读不到 Git，所以只能在打包时确定。
declare const __APP_VERSION__: string
declare const __APP_COMMIT__: string
declare const __APP_COMMIT_DATE__: string
declare const __APP_DIRTY__: boolean
declare const __APP_BUILD_TIME__: string
