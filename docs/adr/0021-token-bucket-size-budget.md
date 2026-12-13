# 21. Token bucket size budgets

- Status: accepted
- Date: 2026-12-14

## Context

Issue #15 budgets `tokenBucket` at ≤ 0.3 kB on top of a typical `createLimiter` import and keeps
`createLimiter()` at ≤ 1.2 kB. `tokenBucket` lives in `./limiter`, whose whole-subpath budget was
1.7 kB (ADR 8) with 1.6 kB used.

## Decision

- `./limiter` also exports `tokenBucket` and the `RateStrategy` and `TokenBucketOptions` types; the
  root re-exports them.
- `size-limit` budgets (min+gzip), measured at this release:
  - `import { createLimiter } from 'promisepilot/limiter'`: stays **1.2 kB** (1 189 B, unchanged:
    the `RateStrategy` refactor of the sliding window paid for its own `typeof` check);
  - new: `import { createLimiter, tokenBucket } from 'promisepilot/limiter'`: **1.5 kB**
    (1 299 B), that is the 1.2 kB `createLimiter` budget plus the 0.3 kB of the issue;
    `tokenBucket` adds 110 B;
  - `./limiter` as a whole: **1.8 kB** (1 729 B; was 1.7 kB), the old subpath plus `tokenBucket`.
- The whole package is 4.84 kB of its 6.5 kB budget.

## Consequences

The three stage-2 features still to come (per-key limiter, adaptive concurrency, hedged requests)
have about 1.66 kB of package budget left. `createLimiter()` has 11 B of headroom, so the keyed
limiter and `aimd` must stay outside it, as ADR 15 requires.
