# Migration page with before/after examples from the codemod's fixtures

Design: `docs/design/promo.md` Q6, Q13. Depends on 04.

## What to build

- **`/migrate/`** — title "Migrate from p-retry, p-limit, p-throttle and p-debounce to
  promisepilot".
- **Run it**: the codemod README's intro and `## Options` (via `section` on
  `packages/migrate/README.md`). If `packages/migrate/package.json` `version` is `0.0.0`, replace
  the `npx` commands with a notice: "Not released on npm yet: `npx @promisepilot/migrate` will
  work from version 0.1.0." (generated from the version, so it disappears on release).
- **Examples**: `site/migrate-examples.json`, an ordered list of
  `{ "fixture": "<lib>/<case>", "caption": "<one sentence>" }`. Pick about twelve: at least two
  per source package (`p-retry`, `p-limit`, `p-throttle`, `p-debounce`), including defaults written
  out (`p-retry/defaults`), a limiter with `activeCount`/`clearQueue`, a CommonJS file, a React
  component (`p-limit/component`), and at least two that end with a `TODO(promisepilot-migrate)`
  comment (e.g. `p-retry/max-retry-time`, `p-retry/randomize`). The build finds
  `<case>.input.<ext>`/`<case>.output.<ext>` in `packages/migrate/test/fixtures/` and renders them
  side by side (stacked on narrow screens) with the file's language for highlighting. Captions
  must describe what the fixture actually shows; read each pair.
- **By hand**: the README's `## Migrating` section (tables for `p-queue`, `p-map`, `p-timeout`,
  `delay` and per-library notes), with a sentence that the codemod does not cover `p-queue` or
  bottleneck.
- No in-browser codemod (Q13).

## Acceptance criteria

- [ ] Unit tests: every manifest entry resolves to an existing input/output pair; at least one
      entry per source package; at least two outputs contain `TODO(promisepilot-migrate)`; the
      "not released" notice appears for `0.0.0` and not for `0.1.0`.
- [ ] e2e: page loads, axe clean, code blocks are keyboard-scrollable (`tabindex="0"` on
      overflowing `pre`).
- [ ] No fixture edited; `pnpm --filter @promisepilot/migrate test` unchanged; no changeset.
