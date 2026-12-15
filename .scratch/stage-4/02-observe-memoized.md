# Stage 4: observeMemoized (promisepilot/observe)

Add `observeMemoized(memoized, observer, opts?)` to `promisepilot/observe`, so memoized calls
become observable operations (and spans through `@promisepilot/otel`) with a hit/stale/join/miss
attribute.

Spec: `docs/spec.md` §4 (Observers block), §10 "Stage 4 → Cache". Decisions:
`docs/design/stage-4.md` Q33, Q35; ADR 40; the event model of ADR 31/36.

## What to build

- `observeMemoized(memoized, observer, opts?)` in `src/observe/observers.ts`, exported from
  `src/observe/index.ts`. It does not import `memoizeAsync`.
- Returns a drop-in `MemoizedFn`: calling it runs one operation with `promisepilot.source:
  'cache'`; `start` carries `promisepilot.cache.result` from `memoized.status(...args)` read just
  before the call (`'fresh'` → `hit`, `'stale'` → `stale`, `'pending'` → `join`, `undefined` →
  `miss`; the trailing caller signal is not passed to `status`); one `finish` with outcome
  (`aborted` for `AbortError`) and duration. No `wait` or `attempt` events; background refreshes
  are not reported. `delete`, `clear`, `status` and `size` are delegated (ADR 36's `Proxy`
  delegate or equivalent), so `size` stays live.
- `ObserveOptions` (`name`, `clock`) as the other observers.

## Acceptance criteria

- [ ] Unit tests: each result value; caller abort finishes `aborted`; an already aborted signal
      finishes `aborted`; a throwing `onEvent` changes nothing; the observed function's result
      equals the unobserved one; members are delegated; `name` and `clock` apply.
- [ ] The observers' fast-check property (spec §6.2 "Observers") includes `observeMemoized`
      operations.
- [ ] Listener-leak and unhandled-rejection coverage includes the observer (spec §6.3).
- [ ] `expectTypeOf`: `observeMemoized` returns the same `MemoizedFn<A, T>` it was given.
- [ ] 100 % coverage of `src/observe/**`.
- [ ] `size-limit`: new entry `./observe: observeMemoized()` ≤ 0.85 kB; `./observe (whole
      subpath)` raised to ≤ 2.85 kB (ADR 40); every other budget unchanged and passing.
- [ ] `@promisepilot/otel` test: an observed memoized call produces one span with
      `promisepilot.cache.result` (no otel code change expected).
- [ ] README observability section lists `observeMemoized` and the `promisepilot.cache.result`
      attribute; API entry under `promisepilot/observe`.
- [ ] `GLOSSARY.md`: "cache result" attribute values.
- [ ] `docs/spec.md` §10 marks the observer implemented with the measured sizes.
- [ ] Changeset: `promisepilot` minor ("Add observeMemoized"), to ship in `0.3.0` with draft 01.

## Dependencies

Depends on 01.
