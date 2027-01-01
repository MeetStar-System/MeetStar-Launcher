import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:4174'

export default defineConfig({
  testDir: './browser-tests',
  outputDir: '../out/playwright',
  use: { baseURL, locale: 'en-US', trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium' },
    { name: 'chromium-reduced-motion', use: { reducedMotion: 'reduce' } },
  ],
  webServer: {
    command: 'pnpm dev --host 127.0.0.1 --port 4174 --strictPort',
    url: baseURL,
    env: { MSL_RELEASE_CHANNEL: 'development' },
  },
})
