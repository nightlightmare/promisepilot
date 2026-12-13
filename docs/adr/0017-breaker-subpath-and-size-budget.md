# 17. The ./breaker subpath and its size budgets

- Status: accepted
- Date: 2026-12-14

## Context

Issue #13 puts the circuit breaker in `promisepilot/breaker` with a 0.7 kB budget for
`createBreaker()`, under the 6.5 kB package budget of ADR 15. The `retry` integration adds code to
`retry()`, which was already at 1.19 kB of its 1.2 kB budget.

## Decision

- `./breaker` exports `createBreaker`, `BreakerOpenError`, `AbortError` and the `Breaker`,
  `BreakerOptions` and `BreakerState` types; the root re-exports all of them.
- `size-limit` budgets (min+gzip), measured at this release:
  - `import { createBreaker } from 'promisepilot/breaker'` (the typical import): **0.8 kB**
    (756 B; was 0.7 kB in the issue, raised for the already-aborted signal check of ADR 16);
  - `./breaker` as a whole: **0.85 kB** (787 B).
- The whole package is 4.25 kB of its 6.5 kB budget.
- `retry()` keeps its 1.2 kB budget (1.2 kB, 1 199 B). To make room for the `BreakerOpenError`
  hint, the internal `parseRetryAfter` no longer clamps a past HTTP-date to 0 (`retry` already
  clamps every hint to `[0, maxDelay]`) and `readRetryAfter` reads headers with optional calls.

## Consequences

`retry()` has no room left: the next feature that touches it needs to pay for itself or come with
an ADR that raises its budget.
