# 15. Stage 2: 6.5 kB package budget and per-feature budgets

- Status: accepted
- Date: 2026-12-14
- Supersedes: the whole-package budget in ADR 8

## Context

ADR 8 set the whole package (`.`) to 4.5 kB min+gzip. At v0.4 it is 3.8 kB. Stage 2 (spec §10) adds
six features: circuit breaker, batching, token bucket, per-key limiter, adaptive concurrency and
hedged requests. The root entry re-exports everything, so the 4.5 kB budget cannot hold them.

## Decision

Settled with the maintainer for all stage-2 features (issues #13–#18):

- The whole-package budget is **6.5 kB** min+gzip (was 4.5 kB).
- The root entry keeps re-exporting everything public (except `promisepilot/testing`).
- Every stage-2 feature has its own `size-limit` budget for its typical import, as in ADR 8:
  `createBreaker()` ≤ 0.7 kB (raised to 0.8 kB in ADR 17), `batch()` ≤ 0.6 kB (raised to 0.85 kB in ADR 19), `tokenBucket` adds ≤ 0.3 kB (ADR 21: 110 B) and `aimd` adds
  ≤ 0.35 kB to a typical `createLimiter` import (ADR 25: 304 B), `createKeyedLimiter()` ≤ 1.6 kB including
  `createLimiter` (ADR 23: 1 499 B), `hedge()` ≤ 0.5 kB (raised to 0.7 kB in ADR 27) and `hedged()` with a percentile delay ≤ 0.8 kB
  (ADR 27: 794 B).
- `createLimiter()` stays ≤ 1.2 kB (raised to 1.25 kB in ADR 25 for the `concurrency` getter and
  the generic concurrency-strategy hook). Limiter extensions are opt-in objects and factories, never new
  branches inside `createLimiter`, so unused code is tree-shaken.
- Each feature ships as its own minor release (one feature per release).

## Consequences

About 2.7 kB is left for the six features at the start of stage 2. A feature that does not fit its
budget needs its own ADR with the smallest honest limit.
