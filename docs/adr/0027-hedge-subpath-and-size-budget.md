# 27. The ./hedge subpath and its size budgets

- Status: accepted
- Date: 2026-12-14
- Supersedes: the `hedge()` budget of ADR 15 (0.5 kB)

## Context

Issue #18 puts hedged requests in `promisepilot/hedge` with budgets of 0.5 kB for `hedge()` and
0.8 kB for `hedged()` with a percentile delay, under the 6.5 kB package budget of ADR 15. As
measured for batching (ADR 19), about 350 B of any cancellable feature is shared code:
`AbortError`, `TimeoutError` and `toAbortError`, `throwIfAborted` and `onAbort` with its
`dispose`, and the range checks. That leaves about 150 B under 0.5 kB for the race itself: one
controller per attempt, the hedge timer, the winner, the primary's error, aborting losers, the
caller's abort and the listener cleanup.

The first full implementation of ADR 26 measured 695 B for `hedge()`. Trimmed without changing
behaviour (the global timers and `Date.now` instead of `defaultClock`, one settling function for
every outcome, the set of running attempts doubling as the "settled" flag), it is 688 B. Dropping
the validation of the percentile fields `hedge` does not use would save about 45 B and a generic
loser reason about 15 B; neither reaches 0.5 kB, and the abort, cleanup and unhandled-rejection
guarantees were not traded for bytes.

## Decision

- `./hedge` exports `hedge`, `hedged`, `AbortError` and the `HedgeOptions` and `PercentileDelay`
  types; the root re-exports `hedge`, `hedged` and the types.
- `size-limit` budgets (min+gzip), measured at this release:
  - `import { hedge } from 'promisepilot/hedge'`: **0.7 kB** (688 B; was 0.5 kB in the issue). This
    is the smallest honest limit for the behaviour ADR 26 requires;
  - `import { hedged } from 'promisepilot/hedge'`: **0.8 kB** (794 B), as in the issue;
  - `./hedge` as a whole: **0.9 kB** (853 B).
- The whole package is 5.84 kB of its 6.5 kB budget.

## Consequences

Stage 2 is complete with about 0.66 kB of package budget left for stage 3.
