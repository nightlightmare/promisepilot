# Docs site skeleton: site/, content helpers, home page, CI job and Pages deployment

Design: `docs/design/promo.md` Q3–Q10, Q15, Q24–Q31, Q42–Q43; ADRs 44, 45. Depends on 01 (the
footer renders the `more-from` block). Reuses `scripts/markdown.mjs` from 02 if merged; otherwise
creates it and 02 rebases onto it.

## What to build

- **Layout** (ADR 44): `site/` at the root, not a workspace package. Root `package.json` scripts
  `site:dev` (`vite --config site/vite.config.mjs`), `site:build`, `site:test`
  (`vitest run --root site`), `site:e2e` (`playwright test -c site/playwright.config.ts`);
  root devDependencies `vite`, `marked`, `shiki`, `@playwright/test`, `@axe-core/playwright`.
  `site/tsconfig.json` (extends `tsconfig.base.json`, DOM lib); the root `typecheck` script runs
  `pnpm -r typecheck && tsc -p site --noEmit`.
- **Vite config** like llmmend's `site/vite.config.mjs`: `root: site/.pages` (generated,
  git-ignored), `base: '/promisepilot/'`, `outDir: site/dist`, multi-page `input` from
  `writePages()`, aliases `^promisepilot$` → `packages/promisepilot/src/index.ts` and
  `^promisepilot/(retry|limiter|timing|breaker|batch|hedge|distributed|testing|observe|fetch|cache)$`
  → `packages/promisepilot/src/$1.ts` (check the actual entry file names in `tsdown.config.ts`),
  and a plugin that emits `sitemap.xml`, `robots.txt`, `llms.txt`/`llms-full.txt` (copied from the
  root once 02 has merged; skipped while they do not exist) and each page's `index.md`.
- **`site/content.mjs`**: `section(file, heading)`, `block(file, name)`, `render(markdown)`
  (marked + shiki, light/dark themes), link rewriting (relative repo paths → GitHub `blob/main` or
  `tree/main` URLs, failing when the path does not exist; README anchors → GitHub README anchors,
  failing when no such heading exists). Missing heading or marker throws with the file and name.
- **`site/pages.mjs`**: a page registry (path, title, description, body builder) and the shared
  layout: `<html lang="en">`, skip link, header with nav (Home, Demos, Comparison, Benchmarks,
  Migrate, API on GitHub, GitHub), `main`, footer. Head: title, description, canonical,
  Open Graph/Twitter text tags, `<link rel="alternate" type="text/markdown" href="index.md">`,
  CSP meta (`default-src 'self'`; add only what the build proves it needs), the Search Console
  meta when `GOOGLE_SITE_VERIFICATION` matches `^[A-Za-z0-9_-]+$`.
- **Footer**: the README's `more-from` block; links to GitHub, npm, license; "Built from commit
  `<short sha>` on `<commit date>`. Latest release on npm: `<packages/promisepilot/package.json
  version>`." (sha/date from `GITHUB_SHA` or `git rev-parse`/`git log -1 --format=%cs`); "No
  cookies, no analytics. The demos run in your browser and send nothing."
- **Home page** (`/`): README tagline, install, first code block and `## Why` (via `section`),
  cards linking the demo, comparison, benchmarks and migration pages (pages not yet built are left
  out of the registry, not linked), and an "API reference" list generated from the README's
  `### promisepilot…` headings under `## API` plus the scoped packages' READMEs, all to GitHub.
- **404.html**, `robots.txt` (allow all, `Sitemap:` line), `sitemap.xml` (every registered page).
- **Style** (`site/src/style.css`): system fonts, light/dark, focus ring, scrolling tables, reduced
  motion; colour tokens copied from llmmend's `site/src/style.css`.
- **CI** (`ci.yml`): new job `site`: checkout, pnpm, Node 24, install, `pnpm site:build`,
  `pnpm site:test`, `pnpm exec playwright install --with-deps chromium`, `pnpm site:e2e`.
- **Deploy** (ADR 45): `.github/workflows/pages.yml` as in llmmend's (push to `main`,
  `workflow_dispatch`, build + deploy jobs, `pages: write`/`id-token: write` only on deploy,
  concurrency `pages`, `cancel-in-progress: false`, `timeout-minutes: 10`), passing
  `GOOGLE_SITE_VERIFICATION: ${{ vars.GOOGLE_SITE_VERIFICATION }}`. Use the action majors of
  llmmend's working workflow (`upload-pages-artifact@v5`, `deploy-pages@v5`), checking the latest
  releases first.
- **Docs**: `site/README.md` (scripts, where content comes from, how to add a page); spec §5 tree
  gains `site/`; GLOSSARY gains **Docs site** and **Demo**; `.gitignore` gains `site/.pages/`,
  `site/dist/`, Playwright output.

`Needs: maintainer` — Settings → Pages → Build and deployment → Source: **GitHub Actions** (before
the first push to `main` that contains `pages.yml`; otherwise re-run the workflow afterwards).

## Acceptance criteria

- [ ] `pnpm site:build` produces `site/dist/index.html`, `404.html`, `sitemap.xml`, `robots.txt`.
- [ ] Unit tests (`site/test/`): `section`/`block` happy path and missing heading/marker errors;
      link rewriting (file, folder, missing path fails, README anchor, missing anchor fails); the
      verification token is ignored when it does not match the pattern; sitemap lists registered
      pages.
- [ ] e2e (`site/e2e/`): every registered page loads without console errors; axe reports no
      violations; no request leaves `localhost`; every internal `href` in `site/dist` resolves to
      a built file; the skip link moves focus to `main`.
- [ ] CI `site` job green; `pnpm typecheck`, `pnpm lint`, `pnpm format:check` pass.
- [ ] `pnpm -r size`, `pnpm -r check:publish` unchanged; no package `files` changed; no changeset.
- [ ] spec §5, GLOSSARY and `site/README.md` updated.
