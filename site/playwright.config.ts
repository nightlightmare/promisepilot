import { defineConfig, devices } from '@playwright/test'

// End-to-end tests against `vite preview` of the built site (run `pnpm site:build` first).
// Chromium only, to keep CI cheap (docs/design/promo.md Q24).
// SITE_E2E_PORT moves the preview server, e.g. when another checkout's preview holds 4173.
const port = Number(process.env.SITE_E2E_PORT ?? 4173)

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: `http://localhost:${port}` },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `pnpm exec vite preview --config site/vite.config.mjs --port ${port} --strictPort`,
    cwd: '..',
    url: `http://localhost:${port}/promisepilot/`,
    reuseExistingServer: !process.env.CI,
  },
})
