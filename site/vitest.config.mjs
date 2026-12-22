import { defineConfig } from 'vitest/config'
import { alias } from './alias.mjs'

// Unit tests only; the end-to-end tests in e2e/ run with Playwright (pnpm site:e2e). Demo tests
// are TypeScript and import promisepilot from packages/promisepilot/src, as the site does.
export default defineConfig({
  resolve: { alias },
  test: { include: ['test/**/*.test.{mjs,ts}'] },
})
