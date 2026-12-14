import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Integration tests (test/integration) run against real servers when their URLs are set
// (REDIS_URL, VALKEY_URL, SRH_URL + SRH_TOKEN) and are skipped otherwise; the unit tests alone
// cover src/ to 100% (stage-3 Q14). The core is tested from source, so no build is needed first.
export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^promisepilot\/(.*)$/,
        replacement: fileURLToPath(new URL('../promisepilot/src/$1/index.ts', import.meta.url)),
      },
    ],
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
