# Stage 3: observers and the event model (promisepilot/observe)

Stage 3 (`docs/spec.md` §4 and §10 "Observers", `docs/design/stage-3.md` Q18–Q30, ADR 30, ADR 31).

## What to build

- `packages/promisepilot/src/observe/emit.ts`: the module-level operation counter, event
  construction, outcome classification by error `name` (`AbortError` → `aborted`, `TimeoutError` →
  `timeout`, `BreakerOpenError`/`QueueClearedError` → `rejected`, else `error`), `error.type`
  (error `name`, or a thrown `Response`'s status as a string), normalising `Observer` to
  `{ onEvent, around }`, and the `onEvent` try/catch. `createFetch` (slice 06) reuses it.
- `observeRetry(observer, opts)`, `observeHedge(observer, opts)`: drop-in functions with the
  signatures of `retry` and `hedge`. Retry: wrap `fn` (one `attempt` per call, through `around`)
  and compose `onRetry` (records the pause start; the next attempt emits the `backoff` wait; the
  user's `onRetry` still runs). Hedge: one attempt per call of `fn`, the primary is 1; losers end
  `aborted`.
- `observeLimiter(limiter, observer, opts)`, `observeKeyedLimiter(keyed, observer, opts)`,
  `observeBreaker(breaker, observer, opts)`: drop-in instances; `run` is observed, `wrap` and
  `get(key)` go through it, every other member (getters included) delegates. Limiter: `queue`
  wait from `run` to the call of `fn`, one attempt. Keyed: `promisepilot.key` only from
  `keyAttribute`. Breaker: `promisepilot.breaker.state` on `start`; a refused call finishes
  `rejected` with no attempt.
- Attributes exactly as in §10; `time` from `opts.clock.now()` (default `Date.now()`); 0 ms waits
  and waits cut by an abort are not reported.
- New entry point `promisepilot/observe` (exports above, the `PilotEvent`, `PilotAttributes`,
  `OnEvent`, `Observer`, `ObserveOptions` types). Not re-exported from the root.

## Acceptance criteria

- [ ] Unit tests on the manual clock for every observer: event order and attributes for success,
      failure, retries with backoff, hedges with losers, queued and aborted-while-queued limiter
      tasks, keyed `get`, open and half-open breakers, already aborted signals, synchronous throws.
- [ ] `around` wraps every attempt exactly once; its exception fails that attempt; a throwing
      `onEvent` changes nothing.
- [ ] fast-check: for random operations (outcomes, waits, aborts) every `start` has exactly one
      `finish`, ids are unique, attempts are 1..n, events of one operation are in time order, and
      the observed result equals the unobserved one.
- [ ] Listener-leak test (10 000 operations on one signal) and unhandled-rejection guard for every
      observer; observers add no listener and no timer.
- [ ] `expectTypeOf`: `observeRetry(o)` is `typeof retry`, `observeLimiter(l, o)` is `Limiter`,
      `observeKeyedLimiter<number>` keeps `Key`.
- [ ] 100% coverage of `src/observe/`.
- [ ] `size-limit`: `observeLimiter` ≤ 0.45 kB, `observeRetry` ≤ 1.6 kB, `./observe` whole
      ≤ 2.3 kB (ADR 30); if an honest implementation does not fit, an ADR with the smallest honest
      limit. Whole package (`.`) unchanged.
- [ ] Dist smoke check for `./observe` on Node 20, Bun and Deno; `exports`, tsdown entry,
      publint/attw pass.
- [ ] README section "Observability" (events, attributes, outcomes, the observed-instance style,
      a console logger example, pointer to `@promisepilot/otel`); spec §10 item marked
      implemented with measured sizes; glossary terms checked; changeset (core minor).

## Dependencies

Depends on 01.
