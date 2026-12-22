// promisepilot and its subpaths resolve to packages/promisepilot/src, so the site and its tests run
// the commit's code (docs/design/promo.md Q5). Shared by vite.config.mjs and vitest.config.mjs.
import { fileURLToPath } from 'node:url'

const here = (path) => fileURLToPath(new URL(path, import.meta.url))

// The entries of packages/promisepilot/tsdown.config.ts.
const subpaths = 'retry|limiter|timing|breaker|batch|hedge|distributed|testing|observe|fetch|cache'

export const alias = [
  { find: /^promisepilot$/, replacement: here('../packages/promisepilot/src/index.ts') },
  {
    find: new RegExp(`^promisepilot/(${subpaths})$`),
    replacement: here('../packages/promisepilot/src/$1/index.ts'),
  },
]
