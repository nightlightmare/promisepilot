import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const core = (path: string) =>
  fileURLToPath(new URL(`../promisepilot/src/${path}`, import.meta.url))

export default defineConfig({
  // Behaviour tests run the rewritten code against the core's sources, so they need no build.
  resolve: {
    alias: [
      { find: /^promisepilot$/, replacement: core('index.ts') },
      { find: /^promisepilot\/(\w+)$/, replacement: core('$1/index.ts') },
    ],
  },
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // The bin is a one-line call of `main` (src/cli.ts), run by the smoke test.
      exclude: ['src/bin.ts'],
      reporter: ['text', 'lcov', 'json-summary'],
      thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 },
    },
  },
})
