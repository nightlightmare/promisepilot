import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Tests run against the core's source (like `paths` in tsconfig.json), so they need no build.
const core = fileURLToPath(new URL('../promisepilot/src/', import.meta.url))

export default defineConfig({
  resolve: {
    alias: [{ find: /^promisepilot\/(\w+)$/, replacement: `${core}$1/index.ts` }],
  },
  test: {
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text', 'lcov', 'json-summary'],
      thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 },
    },
  },
})
