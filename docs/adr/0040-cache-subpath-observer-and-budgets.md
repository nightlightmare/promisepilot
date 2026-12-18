# 40. The cache subpath, its observer, and their size budgets

- Status: accepted
- Date: 2026-12-15
- Amends: ADR 36 (the `./observe` whole-subpath budget)
- Design: `docs/design/stage-4.md` Q3, Q33–Q35
- Amended by: ADR 43 (the measured `./cache` budgets: 0.95 kB and 1.0 kB)

## Context

`memoizeAsync` (ADR 39) needs a home, a budget, and a way to be observed. The root has 0.66 kB
left of 6.5 kB; `./observe` has 20 B left of 2.65 kB. ADR 31 keeps `onEvent` options off the
primitives: observers wrap a primitive or an instance and return a drop-in replacement.

## Decision

- **`promisepilot/cache`** is a new subpath (`src/cache/`), not re-exported from the root. It
  exports `memoizeAsync`, `AbortError` and the types `MemoizeOptions`, `MemoizedFn`,
  `CacheStatus`.
- **`observeMemoized(memoized, observer, opts?)`** in `promisepilot/observe` returns a drop-in
  memoized function: calling it is observed, every member (`delete`, `clear`, `status`, `size`)
  is delegated. Each call is one operation with `promisepilot.source: 'cache'`: `start` carries
  `promisepilot.cache.result`, read from `memoized.status(...args)` just before the call
  (`'fresh'` → `hit`, `'stale'` → `stale`, `'pending'` → `join`, `undefined` → `miss`); then one
  `finish` with outcome and duration. There are no `wait` or `attempt` events, and background
  refreshes are not reported. `observeMemoized` does not import `memoizeAsync`.
- **Budgets** (min+gzip, typical import and whole subpath, measured as every other core budget):
  `memoizeAsync()` ≤ 0.9 kB; `./cache` whole ≤ 0.95 kB; `observeMemoized()` ≤ 0.85 kB including
  the event model; `./observe` whole ≤ 2.85 kB (was 2.65 kB). The root budget is unchanged. If an
  implementation cannot meet one, a follow-up ADR records the smallest honest limit with the
  measurement.

## Consequences

`otelObserver` turns memoized calls into spans with a hit/stale/join/miss attribute without
changes. `status` is public API because the observer needs it. Computing `status` costs one extra
`key(...args)` per observed call. Apps that import only `memoizeAsync` carry no event code.

## Implementation notes (`observeMemoized`)

- The drop-in is a `Proxy` over the memoized function with only an `apply` trap, not ADR 36's
  `delegate`: there is no member to replace, so every property (methods and the `size` getter) is
  read from the original as is, and `size` stays live. `this` is not forwarded, as by
  `memoizeAsync` itself.
- `status` gets the call's arguments without a trailing `AbortSignal` (the same
  `instanceof AbortSignal` test as `memoizeAsync`).
- When `status` throws (a key that cannot be computed), the result is `miss` and the call goes on
  unchanged: it rejects with the key's error, as it would unobserved, and `finish` reports it. The
  observer never throws synchronously where the memoized function would not.
- `finish` carries `promisepilot.attempts: 0`, as every operation without attempts does (a call
  an open breaker refuses).
- Measured: `observeMemoized()` 843 B, `./observe` whole 2.76 kB, within the budgets above.
