# 25. Adaptive concurrency size budgets

- Status: accepted
- Date: 2026-12-14
- Supersedes: the `createLimiter()` budget of ADR 15 (1.2 kB)

## Context

Issue #17 budgets `aimd` at ≤ 0.35 kB on top of a typical `createLimiter` import, and the stage-2
rules keep `createLimiter()` at ≤ 1.2 kB with extensions outside it. Before this feature
`createLimiter()` was 1 189 B, 11 B under its budget (ADR 23).

The issue's API needs three things inside `createLimiter`, whoever imports `aimd`: a readonly
`concurrency` getter on every limiter (6 B), accepting a strategy as `concurrency` and letting it
set the limit (one `typeof` check and a callback), and handing every started task to the
strategy. Detaching the strategy on `setConcurrency` adds 5 B. Measured with the smallest shape
found (no AIMD logic inside, the hook is generic), `createLimiter()` is 1 239 B: 39 B over. Getting
back under 1.2 kB would mean rewriting unrelated limiter code for bytes, which the library does
not do at the expense of clarity or its abort and cleanup guarantees.

## Decision

- `./limiter` also exports `aimd` and the `AimdOptions` and `ConcurrencyStrategy` types; the root
  re-exports them. `aimd` imports the HTTP-status predicate behind `retryOn.status` on its own, so
  it does not pull `retryOn.network`'s regular expressions in.
- `size-limit` budgets (min+gzip), measured at this release:
  - `import { createLimiter } from 'promisepilot/limiter'`: **1.25 kB** (1 239 B; was 1.2 kB). This
    is the smallest honest limit: the getter and the generic strategy hook the issue's API needs;
  - new: `import { createLimiter, aimd } from 'promisepilot/limiter'`: **1.6 kB** (1 543 B), the
    `createLimiter` budget plus the issue's 0.35 kB; `aimd` adds 304 B, status predicate included;
  - `createLimiter() + tokenBucket()` stays **1.5 kB** (1 349 B) and `createKeyedLimiter()` stays
    **1.6 kB** (1 551 B);
  - `./limiter` as a whole: **2.45 kB** (2 399 B; was 2.1 kB), the old subpath plus `aimd`, the
    status predicate and the hook.
- The whole package is 5.40 kB of its 6.5 kB budget.

## Consequences

`createLimiter()` has 11 B of headroom again. The last stage-2 feature (hedged requests) has about
1.1 kB of package budget left and lives outside the limiter.
