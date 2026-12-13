# 7. Limiter subpath and its size budget

- Status: accepted; the size budgets are superseded by ADR 8
- Date: 2026-12-13

## Context

Spec §8 plans a `./limiter` subpath; §5 only budgets the whole package (3.5 kB) and `retry`
(1.2 kB). ADR 4 set up the subpaths for v0.1.

## Decision

- Ship `./limiter` with `createLimiter`, `mapLimit`, the `Limiter`, `LimiterOptions` and
  `RunOptions` types, and `QueueClearedError` and `AbortError` (what the limiter rejects with).
  The root `.` exports the same.
- `size-limit` budgets (min+gzip), mirroring the retry ones:
  - `./limiter: createLimiter()` (`import { createLimiter }`): 1.2 kB;
  - `./limiter` as a whole (with `mapLimit` and the error classes): 1.7 kB.
- The whole package keeps the §5 budget of 3.5 kB.

## Consequences

At v0.2 the whole package is about 2.9 kB, which leaves about 0.6 kB for the v0.3 timing
primitives; they will need a careful size review.
