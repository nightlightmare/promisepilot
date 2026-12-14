# 36. Observer details and the ./observe size budgets

- Status: accepted
- Date: 2026-12-14
- Supersedes: the `./observe` budgets of ADR 30 (`observeLimiter` 0.45 kB, `observeRetry` 1.6 kB,
  whole 2.3 kB)
- Amends: ADR 31 (details it left open)

## Context

ADR 31 fixes the event model and ADR 30 estimates its cost: `observeLimiter` ≤ 0.45 kB,
`observeRetry` ≤ 1.6 kB including `retry` (1.2 kB), `./observe` whole ≤ 2.3 kB. Implementing it
(issue "Stage 3: observers and the event model") settled a few details the ADRs left open and
measured what the model costs.

The shared core in `src/observe/emit.ts` (operation ids, the four event types with their
attributes, outcome and `error.type` classification, the `onEvent` try/catch, `around`, and closing
attempts still running when their operation settles) is about 0.6 kB min+gzip on its own. Making
the observed instances drop-in (a `Proxy` that serves `run` and `wrap`, or `run` and `get`, and
reads every other member, getters included, from the instance with methods bound to it) adds about
0.1 kB. Compaction that kept the behaviour (one emitter for every event type, a lookup table for
outcomes, spreading `error` into the event) moved the total by less than 10 B either way; the
estimates of ADR 30 would need the model itself to shrink.

## Decision

- **Attempts cut short.** Primitives can settle while an attempt is still running: a limiter task
  whose signal aborts, a hedge loser, a retry attempt past `attemptTimeout` or cut by the run's
  abort or `totalTimeout`. Observers add no listeners, so such an attempt is ended when the
  observer learns of it: at `finish`, and for retry also at `onRetry` (before the pause). It ends
  failed with the reason of its own signal when that signal is aborted (retry and hedge, whose
  signals carry `TimeoutError` or `AbortError`), else with the operation's error (limiter). So a
  hedge loser ends `aborted` before `finish`, a retry attempt cut by `attemptTimeout` ends
  `timeout` when the timeout hits, and `finish` is always the operation's last event. A late
  result of such an attempt is ignored.
- **Attributes on every event** are `promisepilot.source`, `promisepilot.name` (when given) and,
  for a keyed limiter with `keyAttribute`, `promisepilot.key` (`undefined` from `keyAttribute`
  omits it). `promisepilot.breaker.state` is on `start` only. `around` gets the attempt's
  attributes (a copy).
- **`error.type`** is the error's `name` when it is a string, else a numeric `status` as a string
  (a thrown `Response`, or any object with one), else `_OTHER` (the OpenTelemetry fallback value).
- **Synchronous throws.** A synchronous throw of `fn` or of `around` fails that attempt (the
  primitive sees a rejection, as it would without an observer). An instance whose own `run` throws
  synchronously gets `start` and `finish` and the observed `run` rethrows synchronously, so the
  result is unchanged.
- **`ObserveOptions.clock`** is a `Clock`, of which only `now()` is used; without one, `Date.now`.
- `size-limit` budgets (min+gzip), measured at this release:
  - `import { observeLimiter } from 'promisepilot/observe'`: **0.9 kB** (851 B);
  - `import { observeRetry } from 'promisepilot/observe'`, with `retry`: **1.9 kB** (1.86 kB);
  - `./observe` as a whole, with `retry` and `hedge`: **2.65 kB** (2.62 kB).
- `./observe` is not re-exported from the root (ADR 30); the whole package stays 5.84 kB.

## Consequences

Users pay these bytes only when they import `promisepilot/observe`. `createFetch` reuses
`emit.ts`, so its own budget (ADR 30: 2.3 kB with `retry`) has to absorb about 0.6 kB of shared
event code when it emits events; the fetch slice measures and records that.
