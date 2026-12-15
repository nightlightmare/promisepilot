# 42. A generated, CI-checked comparison with p-* and bottleneck

- Status: accepted
- Date: 2026-12-15
- Amends: ADR 14 (benchmarks: adds bottleneck and the comparison)
- Design: `docs/design/stage-4.md` Q62–Q69

## Context

Spec §10 asks for a comparison table with p-* and bottleneck (size, cancellation, leaks,
composition) whose numbers come from scripts in the repository. Throughput numbers
(`docs/benchmarks.md`, ADR 14) depend on the machine. A trial measurement showed that the current
p-* releases mostly remove their abort listeners, which the README's "Why" implies they do not,
and that `size-limit`'s `import: "{ default }"` cannot measure default exports.

## Decision

- **Columns, each a measurement**: size (min+gzip of the typical import, `size-limit` with the
  package's preset on generated entry files); `AbortSignal` support; abort while waiting (an
  abort during a queue, backoff or debounce wait rejects before the blocking work ends and frees
  the place); abort listeners left on one long-lived signal after 10 000 operations (the spec §6.3
  method); composition (retry around a limited call of the same family: one outer abort stops the
  backoff, the queued task and the running attempt). "—" with a footnote where an API has no
  signal.
- **Rows**: retry (`p-retry`), concurrency (`p-limit`, `p-queue`, `bottleneck`), rate limit
  (`p-throttle`, `bottleneck`), debounce (`p-debounce`), memoize (`p-memoize`, once
  `promisepilot/cache` exists), each against promisepilot's function for the job. Bottleneck is
  measured as `bottleneck` and `bottleneck/light`.
- **Generated and checked.** `packages/promisepilot/bench/compare.mjs` (`pnpm --filter
  promisepilot compare`) prints the tables with library and Node versions; `--write` replaces the
  blocks between `<!-- comparison:start -->` and `<!-- comparison:end -->` in `README.md` and
  `docs/benchmarks.md`; `--check` fails when they differ. CI's `check` job runs `--check` after
  the build. Competitors are devDependencies of the core package, pinned by the lockfile.
- **Throughput** stays in `docs/benchmarks.md` only, gains a bottleneck case, and is refreshed by
  hand as before.
- **Fairness**: only measured cells; footnotes link the scenario code; README prose may not claim
  more than the table shows.

## Consequences

A dependency update that changes a competitor's size fails `compare --check` until the table is
regenerated in that PR, which is the point. CI gets slower by one `size-limit` run over about a
dozen entries. The README's "Why" loses its implied claim that other libraries leak listeners
unless a measurement shows one does.
