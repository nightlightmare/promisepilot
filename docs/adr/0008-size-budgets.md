# 8. Size budgets: 4.5 kB package, budgets measured on the typical import

- Status: accepted
- Date: 2026-12-13
- Supersedes: the size budgets in ADR 4 and ADR 7

## Context

Spec §5 set 3.5 kB min+gzip for the whole package and 1.2 kB for `retry`. ADR 4 and ADR 7 kept
3.5 kB and added `size-limit` entries for each subpath. At v0.2 the package is already about 3 kB,
with the v0.3 timing primitives still to come. The spec also did not say whether a module budget
covers one function or everything its subpath exports.

## Decision

- The whole package (`.`) budget is **4.5 kB** min+gzip (maintainer decision; was 3.5 kB).
- A per-module budget in the spec applies to the **typical import** of that module, measured with
  `size-limit`'s `import` option: `import { retry } from 'promisepilot/retry'` ≤ 1.2 kB,
  `import { createLimiter } from 'promisepilot/limiter'` ≤ 1.2 kB.
- Each subpath imported as a whole (with helpers such as `retryOn`/`mapLimit` and the error
  classes) has its own, separate limit to catch regressions: `./retry` 1.7 kB, `./limiter` 1.7 kB (raised to 1.8 kB in ADR 21 and to 2.1 kB in ADR 23).
- `docs/spec.md` §5 states this rule next to the budgets.

## Consequences

At v0.2 the whole package is about 3.0 kB, which leaves about 1.5 kB for the v0.3 timing
primitives. `createLimiter` is close to its budget (about 1.19 kB after the shared-signal change,
ADR 5); further limiter features need to pay for themselves or come with a new ADR.
