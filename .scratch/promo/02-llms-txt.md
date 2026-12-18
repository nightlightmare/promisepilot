# Generate llms.txt and llms-full.txt from the READMEs and check them in CI

Design: `docs/design/promo.md` Q32–Q34, ADR 46. No dependencies.

## What to build

`scripts/llms.mjs`, modelled on llmmend's `scripts/llms.mjs`:

- `node scripts/llms.mjs` writes `llms.txt` and `llms-full.txt` at the repository root;
  `--check` exits 1 with "`<files>` out of date: run node scripts/llms.mjs" when either differs.
- **`llms.txt`** (llmstxt.org format):
  - `# promisepilot`, a blockquote with the README tagline (the bold sentence under the badges),
    then one paragraph: `npm i promisepilot`; import from the root or a subpath
    (`promisepilot/retry`, `/limiter`, `/timing`, …); `promisepilot/fetch`, `/testing`, `/cache`,
    `/observe` and `/distributed` are not re-exported from the root (verify each against the
    README's API section and state only what it says); every wait takes an `AbortSignal`.
  - `## API`: one link per `### \`promisepilot…\`` heading under `## API`, to
    `https://github.com/nightlightmare/promisepilot#<anchor>`, followed by the first sentence of
    its first paragraph (llmmend's `sections()` logic: skip code, tables, lists, quotes).
  - `## Guides`: the README's `##` sections before `## API` (Why, Wrapped fetch, Retry with
    backoff, …), same link format.
  - `## Packages`: `@promisepilot/otel`, `/redis`, `/react`, `/migrate`, linking
    `https://github.com/nightlightmare/promisepilot/tree/main/packages/<dir>#readme`, with the
    `description` from each `package.json`.
  - `## Optional`: `llms-full.txt` (GitHub blob URL), the core changelog, `docs/benchmarks.md`.
    Site links are added in slice 10, not here.
- **`llms-full.txt`**: the root README with the badge lines removed, then each scoped package's
  README in the order otel, redis, react, migrate, each preceded by a blank line and kept with its
  own `# @promisepilot/<name>` heading. Relative links (`./packages/…`, `docs/…`) become absolute
  GitHub URLs (`blob/main` for files, `tree/main` for folders).
- Anchors use GitHub's slug rule (lower case, punctuation other than `-` and `_` dropped, spaces
  to hyphens, duplicates suffixed `-1`, `-2`); share the helper so slice 04 can reuse it
  (`scripts/markdown.mjs` exporting `headings(text)` and `anchor(text)`).
- Not added to any package's `files` (ADR 46).

## Acceptance criteria

- [ ] `scripts/llms.mjs` and `scripts/markdown.mjs` with a header comment as in llmmend.
- [ ] `llms.txt` and `llms-full.txt` generated and committed.
- [ ] `scripts/llms.test.mjs` (picked up by `pnpm test:scripts`): sections and first sentences
      from a small fixture README, code fences skipped, anchor rule incl. duplicates and
      backticks, relative-link rewriting, `--check` fails on a stale file and passes on a fresh one.
- [ ] CI `check` job: `node scripts/llms.mjs --check` after `compare --check`.
- [ ] Every API anchor in `llms.txt` exists among the README's headings (asserted in the test on
      the real README).
- [ ] spec §5 tree lists `scripts/llms.mjs`, `scripts/markdown.mjs`, `llms.txt`, `llms-full.txt`.
- [ ] `pnpm -r check:publish` unchanged; no changeset.
