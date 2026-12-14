# 30. Stage-3 core subpaths are not re-exported from the root

- Status: accepted
- Date: 2026-12-14
- Amends: ADR 15 (the root re-exports everything public)

## Context

ADR 15 has the root entry re-export everything public except `promisepilot/testing`, under a
6.5 kB whole-package budget. At the end of stage 2 the package is 5.84 kB. Stage 3 adds three core
subpaths: `./observe` (ADR 31), `./fetch` (ADR 32) and `./distributed` (ADR 33), about 1.5 kB of
their own code on top of the primitives they reuse.

## Decision

- `promisepilot/observe`, `promisepilot/fetch` and `promisepilot/distributed` are subpath-only,
  like `promisepilot/testing`. The root keeps the stage 1–2 primitives and its 6.5 kB budget.
- `size-limit` budgets (min+gzip), typical import and whole subpath as in ADR 8:
  - `./observe`: `observeLimiter` ≤ 0.45 kB; `observeRetry` ≤ 1.6 kB including `retry`; whole
    ≤ 2.3 kB;
  - `./fetch`: `createFetch` ≤ 2.3 kB including `retry`; whole ≤ 2.3 kB;
  - `./distributed`: `createDistributedLimiter` ≤ 0.7 kB; `memoryRateStore` ≤ 0.35 kB; whole
    ≤ 0.9 kB.
- These are design estimates. As in stage 2, the implementing slice records measured sizes, and a
  budget an honest implementation cannot meet gets an ADR with the smallest honest limit.
- Existing primitives get no new options in stage 3, so every stage-2 budget stays.

## Consequences

`import { createFetch } from 'promisepilot'` does not work; the README always shows the subpath.
The root budget keeps about 0.66 kB for later root primitives.
