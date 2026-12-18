# Go live: README and package links to the site, llms site links, homepage, topics, Search Console

Design: `docs/design/promo.md` Q31, Q32, Q38–Q40. Depends on 02, 05, 06, 07 and 08 (all pages
deployed at least once).

## What to build

- **README** (root): under the tagline paragraph, one line "Docs, demos and the comparison:
  <https://nightlightmare.github.io/promisepilot/>"; in `## Comparison` a link to
  `/comparison/`; in `## Migrating` a link to `/migrate/`; in `## Async debounce that understands
  promises` a link to `/demos/stale-debounce/`; in `## Wrapped fetch` a link to `/demos/fetch/`.
  Re-run `node scripts/llms.mjs` and `pnpm --filter promisepilot compare --check`.
- **`packages/promisepilot/package.json`**: `homepage` → `https://nightlightmare.github.io/promisepilot/`.
  Scoped packages unchanged.
- **`scripts/llms.mjs`**: the `## Optional` section gains the site pages (home, both demos,
  comparison, benchmarks, migrate) and `https://nightlightmare.github.io/promisepilot/llms-full.txt`.
- Release: the README and `homepage` ship with the next core release (README is copied at
  `prepack`); no changeset, no version bump.

`Needs: maintainer`:

1. Repository homepage and topics (after the first successful Pages deployment):
   ```sh
   gh repo edit nightlightmare/promisepilot \
     --homepage https://nightlightmare.github.io/promisepilot/ \
     --add-topic typescript,javascript,nodejs,promise,async,abortsignal,retry,exponential-backoff,rate-limit,rate-limiter,concurrency,queue,debounce,throttle,timeout,circuit-breaker,fetch,hedged-requests,p-limit,p-retry
   ```
   Description unchanged.
2. Google Search Console: add a **URL-prefix** property
   `https://nightlightmare.github.io/promisepilot/`, choose the **HTML tag** method, set the
   repository variable `GOOGLE_SITE_VERIFICATION` to the tag's `content` value
   (`gh variable set GOOGLE_SITE_VERIFICATION --repo nightlightmare/promisepilot`), re-run the
   Pages workflow, press Verify, then submit `https://nightlightmare.github.io/promisepilot/sitemap.xml`.

## Acceptance criteria

- [ ] README links point to pages that exist in `site/dist` (test in `scripts/llms.test.mjs` or
      the site's link test: every `nightlightmare.github.io/promisepilot/` URL in README.md and
      llms.txt maps to a built page).
- [ ] `node scripts/llms.mjs --check`, `compare --check`, `pnpm format:check` pass.
- [ ] `pnpm -r check:publish` passes; the core's packed `package.json` shows the new homepage
      (`npm pack --dry-run --json` in the PR description).
- [ ] No changeset.
