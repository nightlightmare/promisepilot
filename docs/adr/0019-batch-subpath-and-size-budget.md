# 19. The ./batch subpath and its size budgets

- Status: accepted
- Date: 2026-12-14

## Context

Issue #14 puts batching in `promisepilot/batch` with a 0.6 kB budget for `batch()`, under the
6.5 kB package budget of ADR 15. The first full implementation of the semantics in ADR 18 measured
882 B min+gzip. About 350 B of it is shared code every cancellable feature uses: `AbortError`,
`TimeoutError` and `toAbortError` (the reasons callers reject with), `onAbort` with its `dispose`,
and the range checks. That leaves about 250 B for batching itself under 0.6 kB, which is not enough
for dedupe, the window and `maxSize`, both result shapes, per-key errors and the two abort modes.

## Decision

- `./batch` exports `batch`, `AbortError` and the `BatchedFn` and `BatchOptions` types; the root
  re-exports `batch` and the types.
- The implementation was trimmed without changing behaviour: one error message for every malformed
  result, the global timers instead of `defaultClock` when no `clock` is given, one settling loop.
  That brought it to 830 B. What is left is the behaviour ADR 18 requires; cancellation (the
  already-aborted check, removing aborted callers, listener disposal) was not traded for bytes.
- `size-limit` budgets (min+gzip), measured at this release:
  - `import { batch } from 'promisepilot/batch'` (the typical import): **0.85 kB** (830 B; was
    0.6 kB in the issue);
  - `./batch` as a whole: **0.9 kB** (852 B).
- The whole package is 4.72 kB of its 6.5 kB budget.

## Consequences

The four stage-2 features still to come (token bucket, per-key limiter, adaptive concurrency,
hedged requests) have about 1.78 kB of package budget left instead of about 2 kB.
