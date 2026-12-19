import { defineConfig } from '@playwright/test'

/** Browser tests run against a live API and web app started by scripts/e2e/web.ts. */
export default defineConfig({
  testDir: 'e2e',
  timeout: 8 * 60_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.WEB_URL ?? 'http://localhost:3100',
    browserName: 'chromium',
    trace: 'retain-on-failure',
    // Headless Chromium rounds glyph positions unless hinting is off, which shows as uneven
    // letter gaps in screenshots that real browsers don't have.
    launchOptions: { args: ['--font-render-hinting=none'] },
  },
  outputDir: 'test-results',
})
