# Stage 4: limiter throughput benchmark with bottleneck

Add `bottleneck` to the limiter throughput benchmarks and record a fresh run.

Spec: `docs/spec.md` §6.5. Decisions: `docs/design/stage-4.md` Q62–Q63; ADR 14, ADR 42.

## What to build

- `bottleneck` (2.19.5) as a devDependency of `packages/promisepilot`.
- `bench/run.mjs`: a `bottleneck` case in both "100k micro-tasks" suites:
  `const limiter = new Bottleneck({ maxConcurrent: concurrency })`, tasks via
  `limiter.schedule(fn)`. If one iteration takes too long for the default `BENCH_TIME`, say so in
  the docs rather than shrinking the task count for one library only.
- `docs/benchmarks.md`: a new results section (Node version, library versions, the table) from
  one `pnpm --filter promisepilot bench` run, and a short "Reading" note for bottleneck. Old
  results stay as history.

## Acceptance criteria

- [ ] `pnpm --filter promisepilot bench` runs every case, bottleneck included, and prints the
      Markdown tables.
- [ ] `docs/benchmarks.md` has the new results with versions; README's "Benchmarks" paragraph
      mentions bottleneck only with numbers from that run.
- [ ] `pnpm lint` and `pnpm format:check` pass; no published file changes (no changeset).

## Dependencies

None.
