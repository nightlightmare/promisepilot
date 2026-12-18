# Comparison and benchmarks pages on the docs site

Design: `docs/design/promo.md` Q6, Q11, Q12. Depends on 04.

## What to build

- **`/comparison/`** — title and `<h1>`: "promisepilot vs p-retry, p-limit, p-queue, p-throttle,
  p-debounce, p-memoize and bottleneck" (derive the list from the rows of the README's
  `comparison` block so it cannot drift; fail the build if the block names a library the title
  generator does not know). Description: size, AbortSignal support, aborts while waiting, leaked
  listeners and composition, measured on every commit. Body: the README `## Comparison` intro,
  the README `comparison` block, then the `comparison` block of `docs/benchmarks.md` (detailed
  tables), then "How this is measured": `pnpm --filter promisepilot compare` and a link to
  `packages/promisepilot/bench/compare/`, and the line "Measured by CI at commit `<sha>`
  (`<commit date>`)". All via `section`/`block`, nothing copied.
- **`/benchmarks/`** — title "promisepilot benchmarks: limiter throughput vs p-limit, p-queue and
  bottleneck". Body: `docs/benchmarks.md` without its `## Comparison` section (which links to
  `/comparison/` instead), including the method, the reproduce command and every recorded result
  with its environment line.
- Tables render with `<caption>` (from the preceding heading) and `<th scope="col">`; footnote
  markers (¹ ²…) stay as text.
- Page-specific prose may not claim more than the tables show (ADR 42).
- Home page cards and nav link both pages.

## Acceptance criteria

- [ ] Both pages built from the source files only; editing a number in the README's block changes
      the page after rebuild (unit test with a temp fixture, not the real file).
- [ ] Unit test: the title's library list equals the libraries in the README block.
- [ ] e2e: both pages load, have exactly one `h1`, every table has a caption, axe clean.
- [ ] `index.md` alternates exist for both pages.
- [ ] `pnpm --filter promisepilot compare --check` still passes; no changeset.
