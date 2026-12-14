# 31. Observability through opt-in observers and one event model

- Status: accepted
- Date: 2026-12-14

## Context

The roadmap asks for "`onEvent` hooks in an OpenTelemetry-compatible format (attempt, wait,
start, finish)" and an optional `@promisepilot/otel`. The obvious design, an `onEvent` option on
every primitive, conflicts with two rules: `retry()` (1.2 kB of 1.2 kB) and `createLimiter()`
(1.24 kB of 1.25 kB) have no room, and ADR 15 forbids new branches inside `createLimiter`. Every
fact an event needs is observable from outside: `retry` passes the attempt number to `fn` and
reports every pause through `onRetry`; a limiter task starts when its `fn` is called; a breaker
rejects without calling `fn`; a hedge attempt is a call of `fn`.

## Decision

- Events come from **observers** in `promisepilot/observe`, which wrap a primitive or an instance
  and return a drop-in replacement: `observeRetry(observer, opts)` and `observeHedge(...)` return
  functions with the signature of `retry` and `hedge`; `observeLimiter(limiter, observer, opts)`,
  `observeKeyedLimiter(...)` and `observeBreaker(...)` return instances whose other members
  delegate. `opts` is `{ name?, clock? }` (`keyAttribute?` for keyed limiters). `createFetch` takes
  an observer directly (ADR 32). Primitives themselves do not change.
- **Model.** Every call is an operation with a process-unique numeric `id`. It emits `start` when
  called, then `wait` and `attempt` events, then exactly one `finish`. `wait`, `attempt` and
  `finish` are emitted when what they describe ends, with its measured duration; waits of 0 ms
  are not reported; a wait cut by an abort is not reported.
- **Shape.** `{ type, id, time, error?, attributes }`: `time` is `clock.now()` (default
  `Date.now()`); `attributes` is a flat map of strings, numbers and booleans named
  `promisepilot.*` (`source`, `name`, `attempt`, `attempts`, `duration_ms`, `outcome`,
  `wait.kind`, `breaker.state`, `key`) plus the stable semantic-convention names `error.type`,
  `http.request.method`, `http.response.status_code`, `server.address` and `server.port`.
- **Outcomes** are `success`, `error`, `aborted`, `timeout` and `rejected` (`BreakerOpenError`,
  `QueueClearedError`), classified by the error's `name` so observers bundle no error classes.
- **Observer** is `onEvent` or `{ onEvent, around? }`. `around(info, fn)` is called around every
  attempt (`info`: `id`, `attempt`, `attributes`) so an adapter can run it in a tracing context;
  its exceptions fail that attempt. Exceptions from `onEvent` are caught and ignored: observation
  never changes an outcome.
- Observers add no `abort` listeners and no timers, and the observed result is always the
  unobserved one.
- Stage 3 covers retry, hedge, limiter, keyed limiter, breaker and fetch. Other primitives can get
  observers later without changing the model.

## Consequences

Users who do not observe pay nothing. Observing means using the returned function or instance,
not passing an option; the README shows both styles side by side. A limiter's rate-limit waits
cannot be told from its concurrency waits, so both are `wait.kind: 'queue'`. Keys are never
emitted unless the user maps them, so personal data does not leak into traces by default.
