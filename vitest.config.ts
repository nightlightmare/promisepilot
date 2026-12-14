import { defineConfig } from 'vitest/config'

// One Vitest project per workspace package; each package keeps its own config (and coverage
// thresholds) in packages/<name>/vitest.config.ts. CI runs `pnpm -r coverage` per package.
export default defineConfig({
  test: {
    projects: ['packages/*'],
  },
})
