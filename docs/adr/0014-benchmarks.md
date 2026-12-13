# 14. Benchmarks

- Status: accepted
- Date: 2026-12-14

## Context

Spec §6.5 asks for limiter throughput against `p-limit` and `p-queue` on 100 000 micro-tasks and
for `retry` overhead without errors against a direct call, with the goal "no more overhead than
`p-queue`". It names no tool, no concurrency, and does not say whether the goal applies to `retry`.
Vitest 5 no longer exports `bench`.

## Decision

- `bench/run.mjs` uses `tinybench` and imports the built `dist` (what users run), started by
  `pnpm bench`. `tinybench`, `p-limit`, `p-queue` and `p-retry` are devDependencies only.
- Limiter cases run at concurrency 1 and 16; `retry` is also compared with `p-retry`.
- The goal applies to both: limiter time per task ≤ `p-queue`'s, and `retry`'s added time per
  successful call ≤ `p-queue`'s time per task.
- Benchmarks are not part of CI or the check chain: timings are noisy on shared runners. Results
  are recorded by hand in `docs/benchmarks.md` when the hot paths change.
- To meet the goal with margin, `retry` skips its per-attempt guard when there is no
  `attemptTimeout` (the run's guard already rejects on abort) and its run guard when there is no
  `signal` and no `totalTimeout`. Behaviour is unchanged; `fn` then gets the run's signal.

## Consequences

A regression is only caught by rerunning `pnpm bench`. The numbers in the docs are tied to one
machine and Node version.
