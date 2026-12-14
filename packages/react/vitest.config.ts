import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const core = (path: string) =>
  fileURLToPath(new URL(`../promisepilot/src/${path}`, import.meta.url))

export default defineConfig({
  // Tests run against the core's sources, so they need no build first (as in tsconfig.json).
  resolve: {
    alias: [
      { find: /^promisepilot$/, replacement: core('index.ts') },
      { find: /^promisepilot\/(\w+)$/, replacement: core('$1/index.ts') },
    ],
  },
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    environment: 'happy-dom',
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text', 'lcov', 'json-summary'],
      thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 },
    },
  },
})
