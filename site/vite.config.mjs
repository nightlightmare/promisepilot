// The docs site: static pages from pages.mjs, styles and scripts from site/src, promisepilot from
// packages/promisepilot/src (so the site always shows the current code). Deployed to GitHub Pages
// by .github/workflows/pages.yml (ADR 44, 45).
//
//   pnpm site:dev     serve at http://localhost:5173/promisepilot/
//   pnpm site:build   build into site/dist; GOOGLE_SITE_VERIFICATION=<token> adds the Search
//                     Console meta tag
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { BASE, commit, robots, sitemap, writePages } from './pages.mjs'

const here = (path) => fileURLToPath(new URL(path, import.meta.url))
const { version } = JSON.parse(readFileSync(here('../packages/promisepilot/package.json'), 'utf8'))

const { input, markdown } = writePages(here('.pages'), {
  ...commit(),
  version,
  googleSiteVerification: process.env.GOOGLE_SITE_VERIFICATION,
})

// The entries of packages/promisepilot/tsdown.config.ts.
const subpaths = 'retry|limiter|timing|breaker|batch|hedge|distributed|testing|observe|fetch|cache'

export default defineConfig({
  root: here('.pages'),
  base: BASE,
  publicDir: false,
  resolve: {
    alias: [
      { find: /^promisepilot$/, replacement: here('../packages/promisepilot/src/index.ts') },
      {
        find: new RegExp(`^promisepilot/(${subpaths})$`),
        replacement: here('../packages/promisepilot/src/$1/index.ts'),
      },
    ],
  },
  server: { fs: { allow: [here('..')] } },
  build: {
    outDir: here('dist'),
    emptyOutDir: true,
    rollupOptions: { input },
  },
  plugins: [
    {
      name: 'promisepilot-site-files',
      generateBundle() {
        const emit = (fileName, source) => this.emitFile({ type: 'asset', fileName, source })
        emit('sitemap.xml', sitemap())
        emit('robots.txt', robots())
        for (const [fileName, source] of Object.entries(markdown)) emit(fileName, source)
        // Generated at the repository root by scripts/llms.mjs (ADR 46).
        for (const name of ['llms.txt', 'llms-full.txt'])
          if (existsSync(here(`../${name}`))) emit(name, readFileSync(here(`../${name}`)))
      },
    },
  ],
})
