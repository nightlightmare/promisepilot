# 23. Keyed limiter size budgets

- Status: accepted
- Date: 2026-12-14

## Context

Issue #16 budgets `createKeyedLimiter()` at ≤ 1.6 kB min+gzip including `createLimiter`, which
stays ≤ 1.2 kB (ADR 15). `createKeyedLimiter` lives in `./limiter`, whose whole-subpath budget was
1.8 kB (ADR 21) with 1 729 B used.

## Decision

- `./limiter` also exports `createKeyedLimiter` and the `KeyedLimiter` and `KeyedLimiterOptions`
  types; the root re-exports them.
- `size-limit` budgets (min+gzip), measured at this release:
  - `import { createLimiter } from 'promisepilot/limiter'`: stays **1.2 kB** (1 189 B, unchanged);
  - new: `import { createKeyedLimiter } from 'promisepilot/limiter'`: **1.6 kB** (1 499 B), as in
    the issue; the keyed limiter adds 310 B to `createLimiter`;
  - `./limiter` as a whole: **2.1 kB** (2 046 B; was 1.8 kB), the old subpath plus
    `createKeyedLimiter`.
- The whole package is 5.15 kB of its 6.5 kB budget.

## Consequences

The two stage-2 features still to come (adaptive concurrency, hedged requests) have about 1.35 kB
of package budget left. `createLimiter()` still has 11 B of headroom.
