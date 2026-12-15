# Stage 4: generated comparison table with p-* and bottleneck

Add a script that measures promisepilot against `p-retry`, `p-limit`, `p-queue`, `p-throttle`,
`p-debounce` and `bottleneck` on size, cancellation, listener leaks and composition, writes the
README comparison table and the detailed tables in `docs/benchmarks.md`, and fails CI when they
are stale.

Spec: `docs/spec.md` §6.5, §10 "Stage 4 → Comparison". Decisions: `docs/design/stage-4.md`
Q62–Q69; ADR 42.

## What to build

- devDependencies of `packages/promisepilot`: `p-throttle`, `p-debounce`, `bottleneck` (and the
  existing `p-limit`, `p-queue`, `p-retry`).
- `bench/compare.mjs` (script `compare`: build, then run) with modules in `bench/compare/`:
  - **size**: generated entry files in a temporary directory (`import x from 'p-limit';
    console.log(x)`; promisepilot from the built `dist` subpaths: `retry`, `createLimiter`,
    `createLimiter` + rate, `debounceAsync`), measured with `size-limit`'s API or CLI (`--json`)
    and the package's preset; `bottleneck` and `bottleneck/light` both;
  - **AbortSignal**: from a per-library descriptor (which call takes a signal);
  - **abort while waiting**: scenarios of ADR 42 per library (queued behind a running task at
    concurrency 1; during a retry backoff; during a debounce wait), real timers with short
    delays; pass = the aborted promise rejects before the blocking work ends and the next task
    still runs;
  - **listeners left**: 10 000 operations on one long-lived signal, counting `abort`
    `addEventListener` minus `removeEventListener` on that signal (spec §6.3 method);
  - **composition**: retry around a limited call within each family (`p-retry` + `p-limit`,
    `p-retry` + `p-queue`, `bottleneck` with its `failed`-event retry, promisepilot `retry` +
    `createLimiter`); pass = one outer abort stops the backoff, the queued task and the running
    attempt;
  - "—" plus a footnote where a library has no signal for the operation.
- Output: Markdown with library versions and the Node version; `--write` replaces the blocks
  between `<!-- comparison:start -->` and `<!-- comparison:end -->` in `README.md` (summary table,
  one row per job and library) and `docs/benchmarks.md` (detailed tables, method, footnotes
  linking `bench/compare/`); `--check` exits non-zero when either differs.
- CI: the `check` job runs `pnpm --filter promisepilot compare --check` after `pnpm -r build`.
- README: a "Comparison" section with the generated table; the "Why" paragraph reworded so it
  claims nothing the table does not show (for example about listener leaks).

## Acceptance criteria

- [ ] `pnpm --filter promisepilot compare` prints every table; `--write` then `--check` passes;
      `--check` fails after any manual edit inside the markers (tested).
- [ ] Two consecutive runs produce identical output (every column is deterministic; scenario
      timing margins are wide enough for CI runners).
- [ ] The scenario code for each library uses only its documented API at the installed version.
- [ ] The CI `check` job runs `compare --check` and passes.
- [ ] `docs/benchmarks.md` documents the method of every column; ADR 42 is linked.
- [ ] `docs/spec.md` §10 Comparison marked implemented.
- [ ] `pnpm lint` and `pnpm format:check` pass; no changeset (the README reaches npm with the
      next core release).

## Dependencies

None. Draft 10 adds the `p-memoize` row after 01 lands.
