# Glossary

- **Attempt**: one call of the function passed to `retry`. Attempts are numbered from 1.
- **Retry run**: everything one `retry` call does, from the first attempt until it settles.
  `totalTimeout` and `signal` apply to the whole run.
- **Retries**: attempts after the first one. `retries: 3` means up to 4 attempts.
- **Backoff**: the pause between attempts, growing as `minDelay * factor^(attempt-1)`, capped by `maxDelay`.
- **Jitter**: randomisation of the backoff delay. `full`: uniform in `[0, base]`; `equal`: uniform
  in `[base/2, base]`; `decorrelated`: uniform in `[minDelay, previous delay * 3]`; `none`: exactly `base`.
- **Retry-After hint**: a delay requested by the server (`Retry-After` header, seconds or HTTP-date)
  that replaces the backoff delay, still capped by `maxDelay`.
- **Attempt timeout**: time limit for one attempt (`attemptTimeout`); hitting it fails that attempt only.
- **Total timeout**: time limit for the whole retry run (`totalTimeout`), pauses included.
- **Clock**: injectable source of time and timers (`now`, `setTimeout`, `clearTimeout`).
  `defaultClock` uses `Date.now` and the global timers.
- **Dispose**: function returned by every abort subscription that removes the listener. Always
  called in `finally`, so long-lived signals never accumulate listeners.
- **Listener leak**: abort listeners left on a signal after the operation that added them settled.
- **Limiter**: queue created by `createLimiter` that bounds how many tasks run at once
  (`concurrency`) and how often they start (`rate`).
- **Task**: one function passed to `limiter.run` (or a call of a `wrap`ped function).
- **Queued task**: a task waiting to start; counted by `size`. **Running task**: started and not
  yet settled; counted by `pending`.
- **Slot**: room for one running task under `concurrency`. A task takes a slot when it starts and
  frees it when its function settles.
- **Start**: the moment a task's function is called. The rate limit counts starts.
- **Sliding window**: the rate-limit rule "at most `limit` starts in any `interval` ms", checked
  against the last `limit` start times kept in a ring buffer.
- **Rate strategy**: a rate-limit spec passed as `rate` (`RateStrategy`, made by `tokenBucket`;
  `{ limit, interval }` becomes the sliding-window one). It holds no state: every limiter creates
  its own **rate state** from it when it is created, so one spec can serve many limiters.
- **Token bucket**: the rate strategy made by `tokenBucket`. Every start takes one **token**;
  tokens **refill** continuously at `refillPerSec` (fractions count) up to `capacity`, which is
  the largest burst. A waiting task starts the moment the next whole token is available.
- **Concurrency strategy**: a spec passed as `concurrency` instead of a number
  (`ConcurrencyStrategy`, made by `aimd`). It holds no state: every limiter creates its own
  **adaptive limit** from it, which watches every task from its start and sets the limiter's
  `concurrency` as tasks settle.
- **AIMD**: additive increase, multiplicative decrease, the concurrency strategy made by `aimd`.
  Every success adds `1 / current` to the limit (+1 per full **round** of `current` successes, up
  to `max`); an **overload error** (one `isOverload` matches: status 429 or 503 by default) sets
  it to `max(min, floor(current · decrease))`.
- **In-flight generation**: the tasks that started since an adaptive limit last decreased. Only
  an overload error of a task in the current generation decreases the limit (and starts a new
  generation), so a burst of concurrent overload errors decreases it once.
- **Keyed limiter**: object created by `createKeyedLimiter` that gives every **key** (a user,
  tenant, host…; any `Map` key) its own **key limiter**, a plain limiter created on demand with the
  same options and its own rate state.
- **Live key**: a key whose limiter the keyed limiter currently holds; counted by `size`.
- **Busy / idle key**: a key is busy while its limiter has queued or running tasks, idle
  otherwise. Its **idle time** counts from when its last task settled or `get(key)` was last called.
- **Dropped key**: a key the keyed limiter forgets, with its limiter and that limiter's state; only
  idle keys are dropped, once idle for `idleTimeout` or **LRU** (least recently used first, where
  `run` and `get` are uses) when there are more than `maxKeys`. Its next use creates a new limiter.
- **Shared signal**: one `AbortSignal` passed to many `run` calls. A limiter adds a single
  `abort` listener per shared signal, not one per task, and removes it when no task using it is
  queued or running.
- **Fixed window**: rate-limit rule (p-queue's `interval`) that resets the count at every
  `interval` boundary; unlike a sliding window it can allow up to `2 × limit` starts in one
  `interval` across a boundary.
- **Priority**: number given to `run`/`wrap`; higher starts first, ties start in insertion order.
- **Paused**: a limiter that starts no queued tasks until `resume()` (`pause()` or
  `autoStart: false`).
- **Empty / idle**: a limiter is empty when nothing is queued (`onEmpty`), idle when also nothing
  is running (`onIdle`).
- **Stop on error**: `mapLimit` mode (default) where the first failure rejects the result and
  cancels the rest.
- **Invocation**: one call of the function wrapped by `debounceAsync`, `throttleAsync` or `latest`.
  Many calls of the wrapper can lead to one invocation; its callers share its result.
- **Burst**: calls of a debounced function less than `wait` ms apart. It ends `wait` ms after its
  last call.
- **Leading / trailing edge**: invoking on the first call of a burst or window (`leading`) or with
  the last waiting call's arguments when it ends (`trailing`).
- **Waiting call**: a call that has not been assigned to an invocation yet; `maxWait` bounds how
  long it waits for a trailing invocation.
- **Throttle window**: the `interval` ms that follow an invocation of a throttled function; no
  other invocation starts inside it.
- **Superseded**: an invocation is superseded when a newer one starts while it is still running
  (its signal aborts, its result is ignored); a waiting call is superseded by a newer call. The
  `superseded` option decides whether their callers share the newer result (`'share'`) or reject
  with `AbortError` (`'reject'`).
- **Dropped call**: a waiting call for which no invocation will run (`trailing: false`); it shares
  the latest invocation's result (`'share'`) or rejects with `AbortError`.
- **Stale result**: the result of a superseded invocation. It never resolves a caller.
- **Dedupe key**: string that identifies identical `dedupe` calls (`JSON.stringify` of the
  arguments by default). Concurrent calls with one key share one call of the function.
- **TTL**: how long `dedupe` keeps reusing a successful result after it settled. Errors are never
  kept.
- **Manual clock**: `Clock` from `promisepilot/testing` whose time moves only on `advance(ms)` or
  `runAll()`; it fires due timers in order and lets promise callbacks run between them.
- **Due time**: the clock time at which a scheduled timer fires: `now()` when it was scheduled
  plus its delay (negative or `NaN` delays count as 0).
- **Circuit breaker**: object created by `createBreaker` that stops calling a failing dependency
  for a while. It is **closed** (calls run), **open** (calls reject at once with
  `BreakerOpenError`) or **half-open** (a few trial calls run).
- **Consecutive failures**: failures with no success between them; a closed breaker opens when
  they reach `failureThreshold`. Neutral calls do not break the run.
- **Failure / neutral call**: a breaker call whose error `isFailure` accepts is a failure; one
  whose error it rejects is neutral, counting neither as a failure nor as a success. By default only
  errors named `AbortError` are neutral.
- **Reset timeout**: how long a breaker stays open (`resetTimeout`) before it becomes half-open.
  The change happens when `state` is read or `run` is called after that time, not on a timer.
- **Trial call**: a call let through while half-open; at most `halfOpenMax` of them. They all
  succeed → closed; any fails → open again with a fresh reset timeout.
- **Breaker generation**: the span between two state changes (or resets) of a breaker. A call only
  counts in the generation it started in.
- **Batch**: the keys collected by a `batch` function and loaded with one call of `loadMany`. It
  starts with its first call and is **dispatched** (handed to `loadMany`) after `maxWait` ms, when
  it holds `maxSize` distinct keys, or on `flush()`.
- **Batch window**: the `maxWait` ms from a batch's first call to its dispatch. Later calls do not
  extend it.
- **Batch key identity**: what `key(k)` returns (the key itself by default), compared with
  SameValueZero. Callers with the same identity in one batch share one key in `loadMany` and its
  result; nothing is cached across batches.
- **Batch signal**: the signal `loadMany` gets. It aborts only when every caller of the batch has
  aborted after dispatch.
- **Hedged request**: a call made by `hedge` or `hedged` that may run its function more than once
  at the same time to cut tail latency. Only for idempotent operations.
- **Primary**: the first attempt of a hedged request, started at once. Its error is the one the
  call rejects with when every started attempt failed.
- **Hedge**: an extra attempt of a hedged request, started `delay` ms after the previous attempt
  started while no attempt has succeeded; at most `maxHedges` of them.
- **Winner / loser**: the first attempt to succeed wins and the call resolves with its value; the
  attempts still running then lose and are aborted. The winner's signal is never aborted.
- **Hedge delay**: how long a hedged request waits before its next hedge: a fixed `delay`, or a
  **percentile delay** read from the **latency window** of a `hedged` function.
- **Latency window**: the ring buffer of the latest `window` winner latencies (each from its own
  attempt's start to its success) a `hedged` function shares across its calls. Until it holds
  `window / 5` of them, the delay is `initial`.
- **Workspace**: the pnpm workspace this repository is since stage 3: the core package
  (`packages/promisepilot`) and the **scoped packages** (`@promisepilot/*`) in `packages/`,
  versioned and released independently.
- **Observer**: what an `observe*` function or `createFetch({ onEvent })` reports to: an `onEvent`
  callback, optionally with an `around` hook that wraps every attempt. An **observed** primitive
  or instance is the drop-in replacement an `observe*` function returns.
- **Operation**: one observed call, from its `start` event to its single `finish` event, joined by
  an `id`. Its **events** are `start`, `wait`, `attempt` and `finish`; all but `start` are
  reported when what they describe ends, with its duration.
- **Outcome**: how an operation or attempt ended: `success`, `error`, `aborted`, `timeout` or
  `rejected` (refused without running: an open breaker or a cleared queue).
- **Wait (event)**: time an operation spent not running: a `queue` wait from a limiter's `run` to
  the start of the task, or a `backoff` wait from retry's `onRetry` to the next attempt. Waits of
  0 ms and waits cut by an abort are not reported.
- **Cut attempt**: an attempt still running when the observer learns it is over (its operation
  settled, or retry moved on after `attemptTimeout`): it ends then, with its aborted signal's
  reason or the operation's error, and its late result is ignored.
- **Runner**: anything with `run(fn, { signal })`: a limiter, a keyed limiter's `get(key)`, a
  distributed limiter's `get(key)`. `createFetch` takes one as `limiter`.
- **Rate store**: a `RateStore`, shared state behind a **distributed limiter**. Its `take(key,
  rule)` atomically records a start and resolves `0`, or records nothing and resolves the ms to
  wait. `memoryRateStore` keeps it in memory, `redisStore` in Redis, Valkey or Upstash.
- **Distributed limiter**: object created by `createDistributedLimiter` that limits how often tasks
  start across every process sharing a rate store and key (a sliding window on the store's
  clock). Per key, local callers wait in FIFO order and only the **head** asks the store.
- **Fail open**: running a task when the rate store fails (`failOpen: true`), instead of rejecting
  it with the store's error.
- **Retryable response**: a response whose request method is in `retry.methods` and whose status
  is in `retry.statuses`; `createFetch` retries it, cancelling its body, and resolves with the last
  one when retries run out.
- **Joined call**: in `createFetch` with `dedupe`, concurrent `GET`/`HEAD` calls with the same key
  that share one underlying call; each caller gets its own clone of the response.
- **Source package**: a library the codemod (`@promisepilot/migrate`) migrates from: `p-retry`,
  `p-limit`, `p-throttle` or `p-debounce`. A **pass** holds one source package's rewrites.
- **Exact rewrite**: a codemod rewrite after which the program behaves the same; anything else
  stays as it was with a **TODO comment** (`// TODO(promisepilot-migrate): …`, one fixed message
  per kind, never added twice).
- **Memoized function**: what `memoizeAsync(fn)` returns (`MemoizedFn`): `fn`'s arguments plus an
  optional trailing caller signal, with `delete`, `clear`, `status` and `size`. It remembers
  successful results per key; errors are never cached.
- **Fresh**: a memoized value less than `ttl` ms after its call settled. A call gets it without
  calling `fn`.
- **Stale**: a memoized value older than `ttl` but less than `ttl + staleWhileRevalidate` ms. A call
  gets it at once and starts a background refresh. Not to be confused with a **stale result** of a
  superseded invocation, which never resolves a caller.
- **Expired**: a memoized value at least `ttl + staleWhileRevalidate` ms old. It is never served; a
  call treats the key as missing, and the entry is dropped lazily (on use, by a sweep or by `size`).
- **Stale-while-revalidate**: serving a stale value at once while refreshing it in the background
  (the name of RFC 5861's directive); the `staleWhileRevalidate` option is how long that lasts.
- **Background refresh**: the call of `fn` a stale hit starts when no call for the key is in
  flight. No caller waits for it and none can cancel it; only `delete`/`clear` abort it when nobody
  joined it. Its failure is swallowed and the stale value stays until it expires.
- **Waiter**: a caller of a memoized function waiting for the key's call in flight (it started the
  call or joined it). A waiter whose signal aborts leaves at once; the call is cancelled when its
  last waiter leaves. Callers without a signal never leave.
- **Cache result**: the `promisepilot.cache.result` attribute of an observed memoized call's
  `start` event (`observeMemoized`), read from `status` just before the call: `hit` (fresh value),
  `stale` (stale value served, refresh started), `join` (joins the key's call in flight) or `miss`
  (calls `fn`; also when the key cannot be computed).
- **Docs site**: the static site in `site/` (not a workspace package), built by Vite from the
  repository's docs and deployed to `https://nightlightmare.github.io/promisepilot/` from every
  push to `main` (ADR 44, 45). Its text is read from the READMEs, marker blocks and
  `docs/benchmarks.md` at build time, never copied by hand.
- **Demo**: an interactive page of the docs site that runs promisepilot from the commit's source
  in the browser (for example a debounced search showing stale results, or a wrapped `fetch`
  against a simulated flaky server). Demos send no requests to other hosts.
