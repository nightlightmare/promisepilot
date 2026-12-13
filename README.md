# 🧭 promisepilot

[![npm](https://img.shields.io/npm/v/promisepilot)](https://www.npmjs.com/package/promisepilot)
[![bundle size](https://img.shields.io/bundlejs/size/promisepilot)](https://bundlejs.com/?q=promisepilot)
[![CI](https://github.com/nightlightmare/promisepilot/actions/workflows/ci.yml/badge.svg)](https://github.com/nightlightmare/promisepilot/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/promisepilot)](./LICENSE)
![zero deps](https://img.shields.io/badge/dependencies-0-brightgreen)

**Retry, rate limiting, concurrency, async debounce and timeouts with one coherent API built around `AbortSignal`.** Zero dependencies, under 4 kB min+gzip, runs everywhere.

```sh
npm install promisepilot
```

Works in Node 20+, Bun, Deno, browsers and Workers. ESM and CommonJS, fully typed.

> **Status: v0.3.** This release ships the core primitives, retry, the limiter (concurrency, rate
> limit, priorities) with `mapLimit`, and the timing helpers (`debounceAsync`, `throttleAsync`,
> `latest`, `dedupe`). A ready-made manual clock (`promisepilot/testing`) is planned next.

## Why

You probably have `p-retry`, `p-limit`, `p-queue`, `lodash.debounce`, a hand-written `sleep` and a `withTimeout` helper in the same project. They don't share cancellation semantics, some leave abort listeners behind on long-lived signals, a timeout usually doesn't cancel the work it gave up on, and a promise-unaware debounce lets a stale search response overwrite a fresh one. `promisepilot` replaces them with primitives that share one model:

- **`AbortSignal` everywhere.** Every function takes a `signal`; every wait (backoff, queue, timeout, sleep) stops immediately when it aborts, and every listener is removed when the operation settles.
- **Composable.** Wrappers return functions with the same signature.
- **Predictable errors.** `AbortError`, `TimeoutError`, `RetryError` (with every attempt), `StopRetry` and `QueueClearedError`.
- **Deterministic tests.** Time (`clock`) and randomness (`random`) are injectable.

## Retry with backoff

```ts
import { retry, retryOn } from 'promisepilot'

const data = await retry(
  async ({ signal }) => {
    const res = await fetch('/api/report', { signal })
    if (!res.ok) throw res // throwing a Response is fine
    return res.json()
  },
  { retries: 5, shouldRetry: retryOn.any(retryOn.network(), retryOn.status()) },
)
```

Respects `Retry-After` headers out of the box. Full, equal and decorrelated jitter.

Wrap a function once with `retryable`; its signature is kept:

```ts
import { retryable, retryOn } from 'promisepilot/retry'

const getUser = retryable((id: string) => api.getUser(id), {
  retries: 3,
  shouldRetry: retryOn.status(429, 503),
})
await getUser('42')
```

## Concurrency + rate limit

```ts
import { createLimiter } from 'promisepilot'

const limiter = createLimiter({ concurrency: 4, rate: { limit: 10, interval: 1000 } })

const results = await Promise.all(
  urls.map((url) => limiter.run((signal) => fetch(url, { signal }).then((r) => r.json()))),
)
```

At most 4 requests run at once and at most 10 start in any 1-second window (a sliding window, not a
token bucket). Priorities, pause/resume, `onIdle()`, and cancelling a queued task frees its place
immediately.

Map over any iterable, sync or async, with a concurrency limit:

```ts
import { mapLimit } from 'promisepilot/limiter'

const users = await mapLimit(ids, 5, (id, index, signal) => api.getUser(id, { signal }))
```

## Async debounce that understands promises

```ts
import { debounceAsync } from 'promisepilot'

const search = debounceAsync(
  (query: string, signal: AbortSignal) =>
    fetch(`/search?q=${query}`, { signal }).then((r) => r.json()),
  300,
)

input.oninput = async () => render(await search(input.value)) // stale responses never win
```

Every caller of a burst gets the result of its last call. When a newer request starts while an older
one is still running, the older one is aborted and its callers get the newer result instead.

## Only the latest result

```ts
import { latest } from 'promisepilot'

const loadTab = latest((id: string, signal: AbortSignal) => api.getTab(id, { signal }))
// switching tabs quickly aborts previous requests; their promises reject with AbortError
```

## Throttle and dedupe

```ts
import { dedupe, throttleAsync } from 'promisepilot/timing'

// At most one save per second; calls in between share the next save's result.
const save = throttleAsync((doc: Doc, signal: AbortSignal) => api.save(doc, { signal }), 1000)

// Concurrent getUser('42') calls share one request; results are reused for 5 seconds.
const getUser = dedupe((id: string) => api.getUser(id), { ttl: 5000 })
```

## Composition

Wrappers keep the function signature, so they nest in either order. The order decides what holds a
limiter slot:

```ts
import { createLimiter, retryable, retryOn } from 'promisepilot'

const limiter = createLimiter({ concurrency: 4, rate: { limit: 10, interval: 1000 } })
const opts = { retries: 5, shouldRetry: retryOn.status(429, 503) }

// The slot is held for every attempt and every backoff pause; retries don't count against `rate`.
const getUser = limiter.wrap(retryable((id: string) => api.getUser(id), opts))

// Each attempt is a separate limiter task: the slot is free during backoff,
// and every attempt counts against `rate`.
const getUserFair = retryable(
  limiter.wrap((id: string) => api.getUser(id)),
  opts,
)
```

| You want                     | Use                           |
| ---------------------------- | ----------------------------- |
| Hold the slot during backoff | `limiter.wrap(retryable(fn))` |
| Free the slot during backoff | `retryable(limiter.wrap(fn))` |

## Timeouts that actually cancel

```ts
import { withTimeout } from 'promisepilot'

// The function gets a signal that aborts on timeout, so the request is really cancelled.
const res = await withTimeout((signal) => fetch(url, { signal }), 5000)
```

## API

### `promisepilot`

Everything below (retry, limiter and timing), plus `sleep`, `withTimeout`, `anySignal`, `AbortError`, `TimeoutError`, `QueueClearedError`, `defaultClock` and the `Clock` type.

#### `sleep(ms, opts?)`

Resolves after `ms`. `opts.signal` rejects it with `AbortError` immediately and clears the timer.

#### `withTimeout(task, ms, opts?)`

`task` is a promise or a function `(signal) => Promise`. Rejects with `TimeoutError` (message from `opts.message`) if it doesn't settle within `ms`, or with `AbortError` when `opts.signal` aborts. A function task gets a signal that aborts in both cases. The task's own error is rethrown unwrapped.

#### `anySignal(...signals)`

Returns `{ signal, dispose }`: `signal` aborts as soon as any input aborts, with that input's reason; `undefined` inputs are ignored. Uses `AbortSignal.any` when available and a leak-free fallback otherwise. Call `dispose()` when done.

### `promisepilot/retry`

#### `retry(fn, opts?)`

Calls `fn({ attempt, retriesLeft, elapsed, signal })` until it resolves.

| Option           | Default        | Meaning                                                                                                |
| ---------------- | -------------- | ------------------------------------------------------------------------------------------------------ |
| `retries`        | `3`            | Retries after the first attempt (up to 4 attempts).                                                    |
| `minDelay`       | `200`          | Base delay, ms.                                                                                        |
| `maxDelay`       | `30_000`       | Cap for every delay, `Retry-After` included, ms.                                                       |
| `factor`         | `2`            | Exponential factor.                                                                                    |
| `jitter`         | `'full'`       | `'full' \| 'equal' \| 'decorrelated' \| 'none'`.                                                       |
| `attemptTimeout` | none           | Time limit per attempt. A timed-out attempt fails with `TimeoutError`.                                 |
| `totalTimeout`   | none           | Time limit for the whole run, pauses included. Rejects with `TimeoutError`.                            |
| `shouldRetry`    | retry all      | `(err, ctx) => boolean \| Promise<boolean>`.                                                           |
| `retryAfter`     | reads header   | `(err) => ms \| undefined`; by default reads `Retry-After` from a thrown `Response` or `err.response`. |
| `onRetry`        | none           | `(err, { ...ctx, delay }) => void`, called before each pause.                                          |
| `signal`         | none           | Cancels the run: rejects with `AbortError` and aborts the running attempt.                             |
| `clock`          | `defaultClock` | Time source, for tests.                                                                                |
| `random`         | `Math.random`  | Jitter randomness, for tests.                                                                          |

How a run ends:

- `fn` resolves → that value;
- retries run out → `RetryError` with `attempts: { error, at }[]` and the last error as `cause`;
- `shouldRetry` returns `false` → the error of that attempt, as is (like `p-retry`);
- `fn` throws `StopRetry` → that `StopRetry`, no more attempts;
- `signal` aborts → `AbortError`; `totalTimeout` passes → `TimeoutError`.

#### `retryable(fn, opts?)`

Returns a function with the same arguments as `fn` that runs every call through `retry`.

#### `retryOn`

Ready-made `shouldRetry` predicates:

- `retryOn.network()`: fetch `TypeError`s (`Failed to fetch`, `fetch failed`, `Load failed`, …), socket error codes (`ECONNRESET`, `ETIMEDOUT`, `UND_ERR_*`, …) and `TimeoutError`s.
- `retryOn.status(...codes)`: HTTP status on the error (`status`, `statusCode` or `response.status`); defaults to 408, 425, 429, 500, 502, 503, 504.
- `retryOn.any(...predicates)`: matches when any predicate does.

### `promisepilot/limiter`

Exports `createLimiter`, `mapLimit`, `QueueClearedError`, `AbortError` and the `Limiter`, `LimiterOptions` and `RunOptions` types.

#### `createLimiter(opts?)`

| Option        | Default        | Meaning                                                                       |
| ------------- | -------------- | ----------------------------------------------------------------------------- |
| `concurrency` | `Infinity`     | Max tasks running at once: an integer ≥ 1 or `Infinity`.                      |
| `rate`        | none           | `{ limit, interval }`: at most `limit` starts in any sliding `interval` (ms). |
| `autoStart`   | `true`         | `false` creates the limiter paused; call `resume()`.                          |
| `clock`       | `defaultClock` | Time source for the rate limit, for tests.                                    |

Invalid values throw `RangeError`. The returned limiter has:

- `run(fn, { priority, signal, key }?)`: queues `fn(signal)` and settles with its result. Higher `priority` starts first (default `0`); equal priorities keep insertion order. `fn` gets `signal`, or a never-aborting one if none is given. `key` is reserved for per-key limits and ignored for now.
- `wrap(fn, { priority }?)`: returns a function with the same signature that goes through `run`.
- `pause()` / `resume()`: stop and restart starting queued tasks; running tasks are not affected.
- `clear(reason?)`: rejects every queued task with `QueueClearedError` (`cause` is `reason`); running tasks are not affected.
- `onEmpty()`: resolves when nothing is queued. `onIdle()`: when nothing is queued or running.
- `size`: number of queued tasks. `pending`: number of running tasks.
- `setConcurrency(n)`: changes the limit on the fly; raising it starts queued tasks at once.

Cancellation through `signal`:

- aborted before or while queued → rejects with `AbortError` and leaves the queue at once; no slot is lost;
- aborted while running → rejects with `AbortError` at once and `fn`'s signal aborts; the slot is freed when `fn` settles, so `concurrency` always bounds the work that is really running.

Many tasks can share one `signal` cheaply: the limiter adds a single `abort` listener per signal, whatever the number of tasks using it, and removes it once none of them is queued or running.

The `rate` window slides: any `interval` ms span holds at most `limit` starts. p-queue's `interval`/`intervalCap` uses fixed windows instead, which can let up to twice `intervalCap` starts through around a window boundary.

#### `mapLimit(items, limit, fn, opts?)`

Calls `fn(item, index, signal)` for every item of an `Iterable` or `AsyncIterable`, at most `limit` at a time, and resolves with the results in input order. Items are pulled lazily as slots free up, so infinite iterables are fine.

- By default (`stopOnError: true`) the first error rejects the result, aborts `signal` for running calls and closes the iterator.
- `stopOnError: false` processes every item and rejects with an `AggregateError` (errors in input order) if any call failed.
- `opts.signal` cancels the same way and rejects with `AbortError`.

### `promisepilot/timing`

Exports `debounceAsync`, `throttleAsync`, `latest`, `dedupe`, `AbortError` and the `DebouncedFn`, `DebounceOptions`, `ThrottleOptions` and `DedupeOptions` types.

`debounceAsync`, `throttleAsync` and `latest` call `fn(...args, signal)`. The signal aborts with `AbortError` when the invocation is superseded or cancelled; pass it on to `fetch` and friends so superseded work is really cancelled. If `fn` doesn't need it, leave the parameter out: `debounceAsync(async (q: string) => …, 300)` returns a function of `(q: string)`. A function with optional or rest parameters must declare the `signal` as its last parameter, because it would otherwise receive the signal in one of them; TypeScript rejects it until it does.

A newer invocation always **supersedes** one that is still running: its signal aborts and its result or error is ignored, so a stale result never resolves a caller.

#### `debounceAsync(fn, wait, opts?)`

Calls less than `wait` ms apart form a burst; the burst leads to one invocation of `fn`.

| Option       | Default        | Meaning                                                                                                                                                              |
| ------------ | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `leading`    | `false`        | Invoke on the first call of a burst.                                                                                                                                 |
| `trailing`   | `true`         | Invoke with the last call's arguments when the burst ends (if a call is still waiting).                                                                              |
| `maxWait`    | none           | Longest time a call waits for the trailing invocation while calls keep coming, ms.                                                                                   |
| `superseded` | `'share'`      | `'share'`: superseded callers get the newer invocation's result. `'reject'`: they reject with `AbortError` at once (a waiting call as soon as a newer call arrives). |
| `clock`      | `defaultClock` | Time source, for tests.                                                                                                                                              |

With `trailing: false`, calls made during the burst don't invoke `fn`: they get the leading invocation's result (`'share'`) or reject with `AbortError` (`'reject'`).

The returned function (`DebouncedFn`) also has:

- `cancel()`: rejects every waiting caller and the callers of the running invocation with `AbortError`, and aborts its signal;
- `flush()`: invokes waiting calls now and resolves with the result; with nothing waiting it resolves with the running invocation's result, or `undefined` when idle;
- `pending`: `true` while a call waits for an invocation or an invocation runs.

#### `throttleAsync(fn, interval, opts?)`

Invocations start at least `interval` ms apart. With `leading` (default `true`) a call invokes at once when no invocation started in the last `interval` ms; calls in between wait, and with `trailing` (default `true`) the last one is invoked when the interval ends. Waiting callers share that invocation's result. Returns a `DebouncedFn`; options also take `clock`.

#### `latest(fn)`

Every call invokes `fn` at once and aborts the previous call's signal; the previous caller rejects with `AbortError` immediately, so only the latest call can resolve. `cancel()` aborts the running call.

#### `dedupe(fn, opts?)`

Calls with the same key that overlap share one call of `fn`. Errors are never cached: a failed call releases its key at once.

| Option  | Default                | Meaning                                                                                                                              |
| ------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `key`   | `JSON.stringify(args)` | `(...args) => string`. Pass your own when arguments are not plain JSON values.                                                       |
| `ttl`   | `0`                    | Also reuse a successful result for `ttl` ms after it settled. `Infinity` keeps it forever (the cache then grows with every new key). |
| `clock` | `defaultClock`         | Time source for `ttl`, for tests.                                                                                                    |

## Testing your code

Pass your own `clock` and `random` to drive time and jitter without global fake timers:

```ts
import { createLimiter, debounceAsync, retry, type Clock } from 'promisepilot'

const clock: Clock = {
  now: () => now,
  setTimeout: (fn, ms) => schedule(fn, ms),
  clearTimeout: (id) => unschedule(id),
}
await retry(fn, { clock, random: () => 0.5 })
const limiter = createLimiter({ rate: { limit: 1, interval: 1000 }, clock })
const search = debounceAsync(fetchResults, 300, { clock })
```

A ready-made manual clock (`promisepilot/testing`) is planned.

## Migrating

| From                                                 | To                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------------ |
| `pRetry(fn, { retries })`                            | `retry(fn, { retries })`                                                 |
| `pTimeout(promise, { milliseconds })`                | `withTimeout(promise, milliseconds)`                                     |
| `delay(ms)`                                          | `sleep(ms)`                                                              |
| `pLimit(4)(fn)`                                      | `createLimiter({ concurrency: 4 }).run(fn)`                              |
| `new PQueue({ concurrency, intervalCap, interval })` | `createLimiter({ concurrency, rate: { limit: intervalCap, interval } })` |
| `pMap(items, fn, { concurrency })`                   | `mapLimit(items, concurrency, fn)`                                       |
| `debounce(asyncFn, 300)` (lodash)                    | `debounceAsync(asyncFn, 300)`                                            |
| `pDebounce(fn, 300)`                                 | `debounceAsync(fn, 300)`                                                 |

When moving a debounced function over, add a trailing `signal: AbortSignal` parameter to it (see [`promisepilot/timing`](#promisepilottiming)) and pass it to `fetch` so superseded requests are really cancelled.

Note that p-queue's `interval` is a fixed window, while promisepilot's `rate` is a sliding window: it never lets more than `limit` starts into any `interval` ms, so the same settings may start some tasks a little later than p-queue around its window boundaries.

## License

MIT © nightlightmare
