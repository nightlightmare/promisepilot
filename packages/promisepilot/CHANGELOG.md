# promisepilot

## 0.3.1

### Patch Changes

- a5143ce: Package metadata: the npm page now links to the docs site (comparison, benchmarks, migration guide and demos), and the README links those pages from its sections. No code changes.

## 0.3.0

### Minor Changes

- cdc4d6b: Add promisepilot/cache with memoizeAsync (stage 4).
  
  - `memoizeAsync(fn, { key, ttl, staleWhileRevalidate, maxKeys, clock })` remembers successful results per key: **fresh** for `ttl` ms after the call settled (default `Infinity`), then **stale** for `staleWhileRevalidate` ms (served at once while one background refresh runs), then expired. Concurrent calls of a key share one call; errors are never cached, and a failed refresh keeps the stale value until it expires.
  - The memoized function keeps `fn`'s arguments and takes an optional trailing `AbortSignal` of the caller's own (never part of the key), so it composes with `latest` and `debounceAsync`. A caller whose signal aborts rejects with `AbortError` at once; `fn`'s shared signal aborts only when every caller waiting for it has left. An already aborted signal rejects before anything.
  - At most `maxKeys` (default 1000) settled keys, least recently used dropped first; keys with a call in flight are never dropped. No timers: expiry is checked lazily, with a sweep at most once per `ttl + staleWhileRevalidate`.
  - Members: `delete(...args)`, `clear()`, `status(...args)` (`'fresh' | 'stale' | 'pending' | undefined`, touches nothing) and `size`.
  - A new subpath, not re-exported from the root; it also exports `AbortError` and the `MemoizeOptions`, `MemoizedFn` and `CacheStatus` types. Size: `memoizeAsync` 0.95 kB, the whole subpath 0.98 kB min+gzip.
- 1373910: Add observeMemoized to promisepilot/observe.
  
  - `observeMemoized(memoized, observer, { name, clock })` returns a drop-in memoized function (same `MemoizedFn` type; `delete`, `clear`, `status` and a live `size` are the original's) whose every call is an operation with `promisepilot.source: 'cache'`.
  - Its `start` carries `promisepilot.cache.result`, read from `status` just before the call: `hit` (fresh), `stale` (stale value served, refresh started), `join` (call in flight) or `miss`. One `finish` follows with the outcome (`aborted` for a caller abort or an already aborted signal) and duration; there are no `wait` or `attempt` events, and background refreshes are not reported.
  - Through `@promisepilot/otel` every memoized call becomes one span with the cache result attribute, so hit rates show up in any tracing backend.
  - It does not import `memoizeAsync`. Size: `observeMemoized` 0.84 kB, the whole `./observe` subpath 2.76 kB min+gzip.

## 0.2.0

### Minor Changes

- 520d00a: Add a distributed rate limit (stage 3): `promisepilot/distributed`.
  
  - `createDistributedLimiter({ store, limit, interval, prefix, failOpen, clock })` limits how often tasks start per key across every process sharing a `RateStore`: at most `limit` starts in any `interval` ms (sliding window, on the store's clock). `run(key, fn, { signal })` and `get(key)`, a `Runner` bound to the key.
  - Per key, callers wait in FIFO order and only the first asks the store; a wait is one timer, and nothing is kept for keys nobody waits for. An aborted waiter leaves at once; a start recorded for an aborted head goes to the next waiter.
  - Store errors reject the caller with the store's error, or run it with `failOpen: true`.
  - `memoryRateStore({ clock })`: the in-memory reference store for tests and single-process use. Redis, Valkey and Upstash come with `@promisepilot/redis`.
  - `RateStore` is `{ take(key, { limit, interval }): Promise<number> }`; implement it for your own backend.
  - A new subpath, not re-exported from the root. Size: `createDistributedLimiter` 0.69 kB, `memoryRateStore` 0.24 kB, the whole subpath 0.87 kB min+gzip.
- aa41a41: Add `promisepilot/fetch`: `createFetch(opts)` returns a drop-in `fetch` with ready-made policies,
  applied in the order dedupe → retry → limiter → timeout. Idempotent requests are retried by default
  (`retries: 2`) on network errors, timeouts and 408, 425, 429, 500, 502, 503 and 504, honouring
  `Retry-After`. A call resolves with the last response when retries run out on a status, and rejects
  with `RetryError` when they run out on an error. Retried responses have their body cancelled. Also
  in this release: a per-attempt `timeout` until the headers, a `limiter` (a `Runner`, or one per
  request), opt-in `dedupe` of concurrent `GET`/`HEAD` calls with a response clone per caller, and
  `onEvent` with HTTP attributes (never the full URL). `createFetch` is not re-exported from the root
  entry.
- 9ce5b49: Add `promisepilot/observe`: opt-in observers for logs, metrics and traces. `observeRetry` and
  `observeHedge` return drop-in versions of `retry` and `hedge`; `observeLimiter`,
  `observeKeyedLimiter` and `observeBreaker` return drop-in instances. Every call becomes an operation
  that emits `start`, `wait`, `attempt` and `finish` events with flat, OpenTelemetry-compatible
  attributes (`promisepilot.*`, `error.type`) and an outcome (`success`, `error`, `aborted`,
  `timeout`, `rejected`). An optional `around` hook runs every attempt, for tracing contexts. The
  subpath is not re-exported from the root, so the root bundle does not grow.

### Patch Changes

- 6b9c4a0: `createFetch` no longer reports a `queue` wait when no `limiter` is set (a clock tick between two statements could produce one).

## 0.1.0

### Minor Changes

- 6f02d99: Add adaptive concurrency, AIMD (stage 2).
  
  - `aimd({ min, max, initial, decrease, isOverload })` returns a `ConcurrencyStrategy` for `createLimiter({ concurrency })`. The limit starts at `initial` (default `min`, 1) and every successful task adds `1 / current`, so it grows by one per full round of successes, up to `max` (default 64).
  - An overload error (`isOverload`, default `retryOn.status(429, 503)`) sets the limit to `max(min, floor(current · decrease))` (default `decrease` 0.5), at most once per in-flight generation: a burst of concurrent 429s halves it once, not down to `min`. Other errors change nothing.
  - `Limiter` has a new readonly `concurrency` getter with the current limit. `setConcurrency(n)` on an AIMD limiter switches it back to a fixed limit for good.
  - `aimd()` is a spec: every limiter, and every key of a keyed limiter, keeps its own limit.
  - New exports from `promisepilot/limiter` and the root: `aimd` and the `AimdOptions` and `ConcurrencyStrategy` types.
  - Size: `createLimiter()` is now budgeted at 1.25 kB min+gzip (was 1.2 kB) for the getter and the strategy hook; `aimd` adds about 0.3 kB.
- b763b5a: Add DataLoader-like batching (stage 2).
  
  - `batch(loadMany, { maxSize, maxWait, key, clock })` returns `load(key, { signal })` with `flush()`. Calls within `maxWait` ms (default `0`: the next macrotask) are loaded with one `loadMany(keys, signal)` call, up to `maxSize` distinct keys (default 100); a full batch dispatches at once.
  - Identical keys in a batch are sent once and share the result; `key` decides identity. Nothing is cached across batches (compose with `dedupe`).
  - `loadMany` returns an array aligned with `keys` or a `Map`. An `Error` in place of a value rejects only that key's callers; a wrong-length array rejects the whole batch with a `TypeError`.
  - An already aborted signal rejects without joining a batch. A caller aborted before dispatch leaves the batch; after dispatch it rejects at once, and the batch's signal aborts when every caller has aborted.
  - New entry point: `promisepilot/batch`; the root re-exports it.
- efb35ed: Add the circuit breaker (stage 2).
  
  - `createBreaker({ failureThreshold, resetTimeout, halfOpenMax, isFailure, clock })` with `run`, `wrap`, `state`, `subscribe` and `reset`. It opens after `failureThreshold` consecutive failures (default 5), rejects calls at once with `BreakerOpenError` for `resetTimeout` ms (default 30 000), then lets `halfOpenMax` trial calls through (default 1): all succeed → closed, any fails → open again.
  - By default every error except an `AbortError` counts as a failure; errors `isFailure` rejects are neutral.
  - `subscribe(cb)` reports state changes; a throwing listener does not affect the others.
  - `BreakerOpenError.retryAfter` is the time in ms until half-open, and `retry` waits for it by default (capped by `maxDelay`), so `retryable(breaker.wrap(fn))` does not hammer an open breaker.
  - New entry point: `promisepilot/breaker`; the root re-exports it.
- d782df6: First release (v0.1): core primitives and retry.
  
  - `sleep`, `withTimeout` (a task function gets a signal that aborts on timeout), `anySignal`.
  - `retry` and `retryable` with exponential backoff (`full`, `equal`, `decorrelated` or no jitter), `Retry-After` support, `attemptTimeout`, `totalTimeout` and `signal`.
  - `retryOn.network()`, `retryOn.status()` and `retryOn.any()` predicates.
  - Typed errors: `AbortError`, `TimeoutError`, `RetryError`, `StopRetry`, `QueueClearedError`.
  - Injectable `clock` and `random` for deterministic tests.
  - Entry points: `promisepilot` and `promisepilot/retry`.
- b8d890e: Add hedged requests (stage 2).
  
  - `hedge(fn, { delay, maxHedges, signal, clock })` calls `fn(signal)` and, while no attempt has succeeded, starts it again `delay` ms after the previous attempt started, up to `maxHedges` extra attempts (default 1). The first success wins and the attempts still running are aborted; the winner's signal never is.
  - A failed attempt does not stop the others. Once every started attempt has failed, the call rejects with the primary's error and no further hedge starts.
  - `hedged(fn, opts)` wraps a function. With `delay: { percentile, window, initial }` it records winner latencies in a ring buffer of `window` samples (default 100) shared by its calls and hedges after that percentile; until `window / 5` samples exist it uses `initial`.
  - An already aborted signal never calls `fn`; an abort rejects at once and aborts every running attempt. Only for idempotent operations.
  - New entry point: `promisepilot/hedge`; the root re-exports `hedge`, `hedged` and the `HedgeOptions` and `PercentileDelay` types.
- 40b5c5f: Add the per-key limiter (stage 2).
  
  - `createKeyedLimiter({ ...limiterOptions, maxKeys, idleTimeout })` with `run(key, fn, { priority, signal })`, `get(key)`, `delete(key)` and `size`. Every key gets its own limiter with the same options, created on demand, with its own rate state (a `tokenBucket` spec gives every key its own bucket).
  - Only idle keys (nothing queued or running) are dropped: after `idleTimeout` ms (default 60 000) and, least recently used first, when there are more than `maxKeys` (default 1000). A busy key is never dropped, so `size` can exceed `maxKeys` until keys become idle.
  - Expired keys are dropped at the next call, never by a timer: an idle keyed limiter holds no timer and does not keep the process alive.
  - `delete(key)` rejects the key's queued tasks with `QueueClearedError` and forgets the key. An already aborted signal rejects with `AbortError` without creating the key.
  - There is no limit across keys built in; the README shows nesting a shared `createLimiter`.
  - New exports from `promisepilot/limiter` and the root: `createKeyedLimiter` and the `KeyedLimiter` and `KeyedLimiterOptions` types.
- 86acf80: Add the limiter (v0.2).
  
  - `createLimiter({ concurrency, rate, autoStart, clock })` with `run`, `wrap`, `pause`, `resume`, `clear`, `onIdle`, `onEmpty`, `size`, `pending` and `setConcurrency`.
  - Sliding-window rate limit (`rate: { limit, interval }`) and priorities (higher first, FIFO on ties).
  - Aborting a queued task removes it from the queue at once; `clear()` rejects queued tasks with `QueueClearedError`.
  - Many tasks can share one `AbortSignal`: the limiter adds one `abort` listener per signal, not per task.
  - `mapLimit(items, limit, fn, { signal, stopOnError })` for `Iterable` and `AsyncIterable` inputs.
  - New entry point: `promisepilot/limiter`.
- 86acf80: `retry`: when `shouldRetry` returns `false`, the run now rejects with that attempt's own error, as `p-retry` does. `RetryError` is only used when every allowed attempt failed.
- 9144fb3: Add the testing helpers (v0.4).
  
  - `createManualClock({ now })` returns a `Clock` to pass as the `clock` option: `await clock.advance(ms)` fires due timers in order and lets promise callbacks run between them, `await clock.runAll()` runs every pending timer, `clock.timers` counts what is left.
  - New entry point: `promisepilot/testing` (not re-exported from the root).
  - `retry` adds much less overhead when no `attemptTimeout`, `totalTimeout` or `signal` is set: about 0.7 µs per successful call instead of 3.3 µs.
  - The README has a migration guide from `p-retry`, `p-limit`, `p-queue`, `p-debounce` and `p-throttle`.
- 9144fb3: `debounceAsync`, `throttleAsync` and `latest` accept functions that take no `AbortSignal`: `debounceAsync(async (q: string) => …, 300)` now compiles, and a function without parameters gives a wrapper of `()` instead of `(...args: unknown[])`. Functions with optional or rest parameters still have to declare the signal as their last parameter. Type-level change only.
- 96d8ae2: Add the timing helpers (v0.3).
  
  - `debounceAsync(fn, wait, { leading, trailing, maxWait, superseded, clock })` with `cancel()`, `flush()` and `pending`. A newer invocation aborts the one still running, so a stale result never resolves a caller; superseded callers share the newer result (`'share'`, default) or reject with `AbortError` (`'reject'`).
  - `throttleAsync(fn, interval, { leading, trailing, clock })`: invocations start at least `interval` ms apart.
  - `latest(fn)`: every call aborts the previous one, like `switchMap`.
  - `dedupe(fn, { key, ttl, clock })`: concurrent identical calls share one call; successful results can be reused for `ttl` ms; errors are never cached.
  - The wrapped function of `debounceAsync`, `throttleAsync` and `latest` gets an `AbortSignal` as its last argument.
  - New entry point: `promisepilot/timing`.
- 36ccf50: Add the token bucket rate strategy (stage 2).
  
  - `createLimiter({ rate: tokenBucket({ capacity, refillPerSec, initial }) })`: every task start takes one token; tokens refill continuously (fractions count) and never above `capacity`; `initial` defaults to `capacity`.
  - A waiting task starts at the exact moment the next token is available, with one timer and no polling.
  - `tokenBucket(...)` returns a `RateStrategy`, a spec rather than shared state: every limiter that gets it creates its own bucket.
  - `rate: { limit, interval }` is still the sliding window, unchanged.
  - The reserved and ignored `key` option of `limiter.run` is removed (it was never released); per-key limits will come with `createKeyedLimiter`.
  - New exports from `promisepilot/limiter` and the root: `tokenBucket` and the `RateStrategy` and `TokenBucketOptions` types.
