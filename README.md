# 🧭 promisepilot

[![npm](https://img.shields.io/npm/v/promisepilot)](https://www.npmjs.com/package/promisepilot)
[![downloads](https://img.shields.io/npm/dm/promisepilot)](https://www.npmjs.com/package/promisepilot)
[![GitHub stars](https://img.shields.io/github/stars/nightlightmare/promisepilot)](https://github.com/nightlightmare/promisepilot/stargazers)
[![bundle size](https://img.shields.io/bundlejs/size/promisepilot)](https://bundlejs.com/?q=promisepilot)
[![CI](https://github.com/nightlightmare/promisepilot/actions/workflows/ci.yml/badge.svg)](https://github.com/nightlightmare/promisepilot/actions/workflows/ci.yml)
[![coverage](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fnightlightmare%2Fpromisepilot%2Fbadges%2Fcoverage.json)](https://github.com/nightlightmare/promisepilot/actions/workflows/ci.yml)
[![provenance](https://img.shields.io/badge/npm-provenance-blue)](https://www.npmjs.com/package/promisepilot#provenance)
[![zero deps](https://img.shields.io/badge/dependencies-0-brightgreen)](https://www.npmjs.com/package/promisepilot?activeTab=dependencies)
[![license](https://img.shields.io/npm/l/promisepilot)](https://github.com/nightlightmare/promisepilot/blob/main/LICENSE)

**Retry, rate limiting, concurrency, async debounce and timeouts with one coherent API built around `AbortSignal`.** Zero dependencies, under 6.5 kB min+gzip, runs everywhere.

Docs, demos and the comparison: <https://nightlightmare.github.io/promisepilot/>

```sh
npm install promisepilot
```

Works in Node 20+, Bun, Deno, browsers and Workers. ESM and CommonJS, fully typed.

```ts
import { createLimiter } from 'promisepilot'
import { createFetch } from 'promisepilot/fetch'

// A drop-in fetch: idempotent requests are retried on network errors and 408/425/429/5xx
// (Retry-After honoured), every attempt times out after 5 s and at most 8 run at once.
const api = createFetch({ timeout: 5000, limiter: createLimiter({ concurrency: 8 }) })

const res = await api('https://api.example.com/users/42', { signal })
if (res.ok) console.log(await res.json())
```

> **Status:** pre-1.0; see the [changelog](https://github.com/nightlightmare/promisepilot/blob/main/packages/promisepilot/CHANGELOG.md) for release history (GitHub releases are tagged `promisepilot@<version>`; 0.1.0 is `v0.1.0`). The package ships the core primitives, retry, the limiter (concurrency, rate
> limit with a sliding window or a token bucket, priorities) with `mapLimit`, the timing helpers (`debounceAsync`, `throttleAsync`,
> `latest`, `dedupe`), a circuit breaker (`createBreaker`), DataLoader-like batching (`batch`),
> hedged requests (`hedge`, `hedged`), a wrapped `fetch` with ready-made policies (`promisepilot/fetch`), observers for logs and traces (`promisepilot/observe`),
> a distributed rate limiter (`promisepilot/distributed`), a memoizer with TTL and stale-while-revalidate (`promisepilot/cache`)
> and a manual clock for tests (`promisepilot/testing`).

## Why

You probably have `p-retry`, `p-limit`, `p-queue`, `lodash.debounce`, a hand-written `sleep` and a `withTimeout` helper in the same project. They don't share cancellation semantics: some take a signal per call, some one per instance and some none at all, so one abort does not always reach a retry's backoff, the queued attempt and the running one ([Comparison](#comparison)); a timeout usually doesn't cancel the work it gave up on, and a promise-unaware debounce lets a stale search response overwrite a fresh one. `promisepilot` replaces them with primitives that share one model:

- **`AbortSignal` everywhere.** Retries, limiters, timeouts and `sleep` take a `signal` per call, and debounced and throttled functions hand `fn` one that aborts when its invocation is superseded or cancelled; every wait (backoff, queue, timeout, sleep) stops immediately when it aborts, and every listener is removed when the operation settles.
- **Composable.** Wrappers return functions with the same signature.
- **Predictable errors.** `AbortError`, `TimeoutError`, `RetryError` (with every attempt), `StopRetry` and `QueueClearedError`.
- **Deterministic tests.** Time (`clock`) and randomness (`random`) are injectable.

## Wrapped fetch

`createFetch(opts)` from `promisepilot/fetch` returns a function with `fetch`'s signature, so it
drops in wherever a `fetch` is accepted. It applies, in this order: dedupe → retry → limiter →
timeout → `fetch`. Every attempt takes a limiter slot; no slot is held during a backoff pause.

Try it against an in-browser flaky server (retries, `Retry-After`, hedging, the breaker): [fetch demo](https://nightlightmare.github.io/promisepilot/demos/fetch/).

```ts
import { createKeyedLimiter } from 'promisepilot'
import { createFetch } from 'promisepilot/fetch'

const perHost = createKeyedLimiter<string>({ concurrency: 4, rate: { limit: 10, interval: 1000 } })

const api = createFetch({
  retry: { retries: 3, totalTimeout: 20_000 }, // default { retries: 2 }; false turns it off
  timeout: 5000, // per attempt, until the response headers
  limiter: (req) => perHost.get(req.url.host), // a limiter, or one per request (or undefined)
  dedupe: true, // join concurrent identical GET/HEAD calls
  onEvent: console.log, // events, see Observability
})
```

**What is retried.** Requests whose method is idempotent (`retry.methods`, default `GET`, `HEAD`,
`OPTIONS`, `TRACE`, `PUT`, `DELETE`) on a status in `retry.statuses` (default 408, 425, 429, 500,
502, 503, 504), on a network error (`retryOn.network()`) or on a `timeout`. `Retry-After` (seconds or
a date) is honoured. `POST` and `PATCH` are sent once unless you add them to `methods`. A request
whose `init.body` is a `ReadableStream` is sent once; other bodies are sent again, and a `Request`
input is cloned for every attempt (never consumed). A `shouldRetry` of your own replaces the status
and network rule (not the method rule) and sees every response that is not `ok` and every error.

**What a call settles with.** Like `fetch`, a response that is not retried resolves the call
whatever its status, so `if (res.ok)` keeps working:

| What happened                                  | The call                                      |
| ---------------------------------------------- | --------------------------------------------- |
| A response that is not retried (200, 404, ...) | resolves with it                              |
| Retries ran out on a retryable status          | resolves with the last response               |
| Retries ran out on an error                    | rejects with `RetryError` (`cause`: the last) |
| A single attempt (not retried) failed          | rejects with its error (`TypeError`, ...)     |
| `init.signal` aborted                          | rejects with `AbortError`                     |
| `timeout` (one attempt) / `retry.totalTimeout` | `TimeoutError` (the first is retried)         |

Responses that are retried have their body cancelled before the pause, so they do not hold a
connection. `input` and `init` pass through unchanged except `signal`, so platform options
(`dispatcher` in Node, `next` in Next.js, `cf` in Workers) survive. The underlying `fetch` is
`opts.fetch`, else `globalThis.fetch` read at every call (mocks installed later are used).

**Signals.** `init.signal` (or a `Request` input's signal) stops any wait and the running attempt.
Once the call resolved, nothing of ours aborts the response, but your signal still aborts its body.

**Limiter per host.** `limiter` takes anything with `run(fn, { signal })` (a `Runner`): a limiter, a
keyed limiter's `get(key)`, or a function of `{ method, url, headers }` returning one or `undefined`.

**Dedupe** is off by default. `dedupe: true` joins concurrent `GET` and `HEAD` calls without a body
whose method, URL and headers are all equal (so different credentials never share a response);
`dedupe: { key: (req) => string }` sets your own key. Every caller gets its own response
(`response.clone()`); a caller that aborts rejects alone, and the shared request is aborted when all
of its callers have. Nothing is cached once it settles.

**Observability.** `onEvent` takes an observer (see [Observability](#observability)): every
underlying call is an operation with `promisepilot.source: 'fetch'`, `http.request.method`,
`server.address` and `server.port`; attempts and `finish` carry `http.response.status_code`; limiter
`queue` and `backoff` waits are reported. The full URL is never emitted: query strings carry
secrets.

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

At most 4 requests run at once and at most 10 start in any 1-second window (a sliding window).
Priorities, pause/resume, `onIdle()`, and cancelling a queued task frees its place
immediately.

### Token bucket

When an API allows bursts and then a steady rate, use a token bucket instead:

```ts
import { createLimiter, tokenBucket } from 'promisepilot'

// Up to 10 requests at once after a quiet period, then 2 per second on average.
const limiter = createLimiter({
  concurrency: 4,
  rate: tokenBucket({ capacity: 10, refillPerSec: 2 }),
})
```

Every start takes one token; tokens refill continuously and never pile up above `capacity`. A
waiting task starts at the exact moment the next token is available, with one timer and no polling.
`tokenBucket(...)` is only a description: every limiter you pass it to gets its own bucket.

### Adaptive concurrency

When you don't know how much load a backend takes, let the limiter find out:

```ts
import { aimd, createLimiter } from 'promisepilot'

const limiter = createLimiter({ concurrency: aimd({ max: 32 }) })

const get = (url: string) =>
  limiter.run((signal) =>
    fetch(url, { signal }).then((r) => {
      if (!r.ok) throw Object.assign(new Error(r.statusText), { status: r.status })
      return r.json()
    }),
  )
```

It works like TCP congestion control (AIMD: additive increase, multiplicative decrease). The limit
starts at `min` (1) and grows by one after every full round of successful tasks, up to `max`. An
overload error (status 429 or 503 by default) halves it, at most once per round of in-flight
tasks: when 20 concurrent requests all get a 429, the limit halves once, not twenty times. Other
errors leave it alone. `limiter.concurrency` shows the current limit, and `setConcurrency(n)`
switches back to a fixed one. Every limiter (and every key of a keyed limiter) adapts on its own.

Some requests still fail while the limit probes for more room, so pair it with `retry` (see
[Composition](#composition)).

### Per-key limits

To limit each user, tenant or host on its own, give every key its own limiter:

```ts
import { createKeyedLimiter, tokenBucket } from 'promisepilot'

// Per host: 2 requests at once, bursts of 5, then 1 per second.
const perHost = createKeyedLimiter({
  concurrency: 2,
  rate: tokenBucket({ capacity: 5, refillPerSec: 1 }),
})

const get = (url: URL) => perHost.run(url.host, (signal) => fetch(url, { signal }))
```

Every key gets a limiter with the same options and its own rate state, created on first use.
Keys with nothing queued or running are dropped after `idleTimeout` (default 1 minute) and, least
recently used first, when there are more than `maxKeys` (default 1000). A busy key is never
dropped. Nothing runs in the background: an idle keyed limiter holds no timer.

There is no limit across keys built in. For one, nest a shared limiter inside:

```ts
import { createKeyedLimiter, createLimiter } from 'promisepilot'

const perHost = createKeyedLimiter({ concurrency: 2 })
const total = createLimiter({ concurrency: 16 })

const get = (url: URL, opts?: { signal?: AbortSignal }) =>
  perHost.run(url.host, (signal) => total.run(() => fetch(url, { signal }), { signal }), opts)
```

Take the per-key slot first, as here: the other way round, tasks of one busy key would hold shared
slots while they wait for their key, and could starve every other key.

Map over any iterable, sync or async, with a concurrency limit:

```ts
import { mapLimit } from 'promisepilot/limiter'

const users = await mapLimit(ids, 5, (id, index, signal) => api.getUser(id, { signal }))
```

## Distributed rate limits

When several processes call one API, a per-process rate limit multiplies by the number of
processes. `createDistributedLimiter` keeps the count in a shared **rate store**, so the limit
holds across all of them:

```ts
import { createDistributedLimiter } from 'promisepilot/distributed'
import { redisStore } from '@promisepilot/redis'

// At most 100 requests per minute per API key, across every process sharing this Redis.
const quota = createDistributedLimiter({
  store: redisStore(redis),
  limit: 100,
  interval: 60_000,
})

const call = (apiKey: string, path: string, signal?: AbortSignal) =>
  quota.run(apiKey, (signal) => fetch(`${base}${path}`, { signal }), { signal })
```

The limit is a sliding window, like `rate: { limit, interval }` locally: at most `limit` starts in
any `interval` ms for a key, counted by the store's own clock (Redis server time), so machines with
skewed clocks agree. For one limit for everything, use one constant key (`quota.run('global', fn)`).
`get(key)` returns a `Runner` bound to the key, to pass wherever a limiter is taken.

It limits the rate only. For "10 per second across the cluster, 4 at once per process", nest it
inside a local `createLimiter`:

```ts
import { createLimiter } from 'promisepilot/limiter'

const local = createLimiter({ concurrency: 4 })
const getUser = local.wrap((id: string) =>
  quota.run('users-api', (signal) => api.getUser(id, { signal })),
)
```

Per key, callers wait in a local FIFO queue and only the first one asks the store, so waiting
callers cost one store request per key per process per wake-up, not one each. When the store fails,
the caller rejects with the store's error; with `failOpen: true` the task runs anyway (whether an
outage may exceed a third-party quota is your call). `memoryRateStore()` is an in-memory store for
tests and single-process use.

The Redis store is [`@promisepilot/redis`](https://github.com/nightlightmare/promisepilot/tree/main/packages/redis#readme):
`redisStore(client)` takes an ioredis (or iovalkey), node-redis or `@upstash/redis` client, so it
runs on Redis, Valkey and Upstash, including edge runtimes; its README covers each client, Redis
Cluster and memory use.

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

See it next to a timer-only debounce on a slow search API: [stale debounce demo](https://nightlightmare.github.io/promisepilot/demos/stale-debounce/).

## Only the latest result

```ts
import { latest } from 'promisepilot'

const loadTab = latest((id: string, signal: AbortSignal) => api.getTab(id, { signal }))
// switching tabs quickly aborts previous requests; their promises reject with AbortError
```

### In React

[`@promisepilot/react`](https://github.com/nightlightmare/promisepilot/tree/main/packages/react#readme)
wraps `debounceAsync` and `latest` in hooks that render `{ status, data, error }` and abort on
unmount, so stale results and `AbortError`s never reach your components:

```tsx
import { useDebouncedAsync } from '@promisepilot/react'

const { status, data, run } = useDebouncedAsync(
  (q: string, signal: AbortSignal) => api.search(q, { signal }),
  300,
)
// <input onChange={(e) => run(e.target.value)} />
```

## Throttle and dedupe

```ts
import { dedupe, throttleAsync } from 'promisepilot/timing'

// At most one save per second; calls in between share the next save's result.
const save = throttleAsync((doc: Doc, signal: AbortSignal) => api.save(doc, { signal }), 1000)

// Concurrent getUser('42') calls share one request; results are reused for 5 seconds.
const getUser = dedupe((id: string) => api.getUser(id), { ttl: 5000 })
```

## Caching async results

`memoizeAsync` remembers what an async function returned, per key, with a time to live:

```ts
import { memoizeAsync } from 'promisepilot/cache'

const getUser = memoizeAsync(
  (id: string, signal: AbortSignal) => fetch(`/api/users/${id}`, { signal }).then((r) => r.json()),
  { ttl: 60_000, maxKeys: 500 },
)

await getUser('42') // calls fetch
await getUser('42') // within a minute: the remembered value, no call
```

Concurrent calls of a key share one call, and errors are never cached: every caller waiting for a
failed call gets the error, and the next call tries again. The key is `JSON.stringify` of the
arguments unless you pass `key: (...args) => anyMapKey`. At most `maxKeys` (default 1000) settled
keys are kept, least recently used dropped first. Nothing runs on a timer: expired entries are
dropped when the cache is used, so a cache holds no timer and never keeps a process alive.

**Stale-while-revalidate.** With `staleWhileRevalidate`, a value that is older than `ttl` is still
served, at once, for that many more ms, while one background call refreshes it:

```ts
const getConfig = memoizeAsync(loadConfig, { ttl: 10_000, staleWhileRevalidate: 50_000 })
// 0-10 s after a load: fresh. 10-60 s: the old value at once, plus one refresh in the background.
// After 60 s: expired, the caller waits for a new load.
```

A failed refresh is invisible (log it inside `loadConfig`, or wrap it in `retryable`); the stale
value stays until it expires and the next stale call tries again.

**Caller signals.** The memoized function takes `fn`'s arguments plus an optional `AbortSignal` of
the caller's own: `getUser('42', signal)`. `fn` gets a shared signal of its own instead. A caller
whose signal aborts rejects with `AbortError` at once; the shared call goes on for the others and
is aborted only when every caller waiting for it has left (callers without a signal never leave).
Because the memoized function keeps `fn`'s shape, `latest(getUser)` and
`debounceAsync(getUser, 300)` pass their signals straight through. The signal is recognised with
`instanceof AbortSignal` (a signal from another realm, such as an iframe, is an ordinary argument)
and is never part of the key.

Against `p-memoize`, which takes no signal, the [Comparison](#comparison) measures the memoize row:
size, a caller that aborts while sharing a call, listeners left on a long-lived signal, and
`latest(memoizeAsync(fn))`.

**Invalidation.** `getUser.delete('42')` forgets a key and `getUser.clear()` forgets them all:
callers already waiting still get the call in flight, its result is not stored, and the next call
starts afresh. `getUser.status('42')` tells what a call would do (`'fresh'`, `'stale'`, `'pending'`
for joining a call in flight, `undefined` for calling `fn`) without counting as use;
`getUser.size` counts live entries. To see hit rates in logs or traces, wrap it with
[`observeMemoized`](#observability): every call then reports whether it was a hit, stale, a join
or a miss.

> **On a server, a memoized function at module scope is shared by every request.** Make sure the
> key includes whatever separates users (a tenant or user id, an auth scope), or create the
> memoized function per request, or one user's data will be served to another.

A call of the memoized function from inside `fn` with the same key waits for itself and never
settles, as with any memoizer.

### `dedupe` or `memoizeAsync`?

`dedupe` (in the root and `promisepilot/timing`, about 0.3 kB) joins concurrent calls and can reuse
a result for a `ttl`, with one timer per cached result and no bound. `memoizeAsync`
(`promisepilot/cache`, under 1 kB) adds caller signals, stale-while-revalidate, a bounded LRU,
`delete`/`clear`/`status`, and no timers. Use `dedupe` to collapse bursts of identical calls; use
`memoizeAsync` when results should be remembered.

## Circuit breaker

```ts
import { BreakerOpenError, createBreaker } from 'promisepilot/breaker'

// Opens after 5 consecutive failures, rejects at once for 30 s, then lets one trial call through.
const breaker = createBreaker({ failureThreshold: 5, resetTimeout: 30_000 })
breaker.subscribe((state) => metrics.gauge('payments.breaker', state))

const charge = breaker.wrap((order: Order) => api.charge(order))

try {
  await charge(order)
} catch (err) {
  if (err instanceof BreakerOpenError) showRetryLater(err.retryAfter) // ms until a trial call
}
```

## Batching

```ts
import { batch } from 'promisepilot/batch'

// getUser() calls made in the same tick become one request; a repeated id is sent once.
// api.getUsers returns (User | Error)[] in the order of ids, or a Map<id, User>.
const getUser = batch((ids: string[], signal: AbortSignal) => api.getUsers(ids, { signal }))

const [alice, bob] = await Promise.all([getUser('alice'), getUser('bob', { signal })])
```

## Hedged requests

> **Only for idempotent operations.** A hedged call may run your function several times at once;
> aborting the losers does not undo what they already did on the server.

```ts
import { hedge, hedged } from 'promisepilot/hedge'

// If the request has not succeeded after 50 ms, send a second one; the first success wins and
// the other request is aborted.
const res = await hedge((signal) => fetch(url, { signal }), { delay: 50, signal })

// Hedge after the p95 latency of recent successful calls (50 ms until 20 latencies are recorded).
const getUser = hedged((id: string, signal: AbortSignal) => api.getUser(id, { signal }), {
  delay: { percentile: 95, initial: 50 },
})
```

A failed attempt does not stop the others; when every attempt has failed, the call rejects with the
first attempt's error, exactly what you would have got without hedging. Hedging is not retrying:
compose with `retryable` for that.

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

With a circuit breaker, put `retry` **outside**: `retryable(breaker.wrap(fn))`. Every attempt goes through the breaker and counts towards `failureThreshold`, and when the breaker is open `retry` waits for `BreakerOpenError.retryAfter` (the time until half-open, capped by `maxDelay`) instead of hammering it. `breaker.wrap(retryable(fn))` is the other way round: the breaker sees one call per whole retry run (a failure only when every attempt failed), and an open breaker rejects the run without retrying.

```ts
import { BreakerOpenError, createBreaker, retryable, retryOn } from 'promisepilot'

const breaker = createBreaker({ resetTimeout: 10_000 })
const getUser = retryable(
  breaker.wrap((id: string) => api.getUser(id)),
  {
    retries: 5,
    maxDelay: 10_000, // at least resetTimeout, so a single pause reaches half-open
    // retryOn.network() and retryOn.status() never match BreakerOpenError: list it to wait it out.
    shouldRetry: retryOn.any(retryOn.status(), (err) => err instanceof BreakerOpenError),
  },
)
```

| You want                                            | Use                              |
| --------------------------------------------------- | -------------------------------- |
| Count every attempt, wait for half-open             | `retryable(breaker.wrap(fn))`    |
| Count whole retry runs, fail fast when open         | `breaker.wrap(retryable(fn))`    |
| Don't take a limiter slot while the breaker is open | `breaker.wrap(limiter.wrap(fn))` |

## Observability

Wrap a primitive or an instance with an **observer** from `promisepilot/observe` and use the result
instead: it has the same signature (or is a drop-in instance) and emits events. The primitives
themselves never change, and you pay nothing unless you observe.

```ts
import { createLimiter, retryOn } from 'promisepilot'
import { observeLimiter, observeRetry, type PilotEvent } from 'promisepilot/observe'

// A console logger: one line per event.
const log = (e: PilotEvent) => {
  const { 'promisepilot.source': source, 'promisepilot.name': name, ...rest } = e.attributes
  console.log(`#${e.id} ${name ?? source} ${e.type}`, rest, e.error ?? '')
}

const retry = observeRetry(log, { name: 'users' }) // same signature as retry
const limiter = observeLimiter(createLimiter({ concurrency: 4 }), log, { name: 'db' })

const user = await retry(({ signal }) => api.getUser(id, { signal }), {
  shouldRetry: retryOn.status(),
})
// #1 users start {}
// #1 users attempt { 'promisepilot.attempt': 1, 'promisepilot.duration_ms': 87, 'promisepilot.outcome': 'error', 'error.type': '503' } Response {...}
// #1 users wait { 'promisepilot.wait.kind': 'backoff', 'promisepilot.duration_ms': 143 }
// #1 users attempt { 'promisepilot.attempt': 2, 'promisepilot.duration_ms': 64, 'promisepilot.outcome': 'success' }
// #1 users finish { 'promisepilot.attempts': 2, 'promisepilot.duration_ms': 294, 'promisepilot.outcome': 'success' }
```

Every call is an **operation** with a process-unique `id`: a `start` event when it is called, then
`wait` and `attempt` events, then exactly one `finish`. `wait`, `attempt` and `finish` are emitted
when what they describe ends, with its measured `promisepilot.duration_ms`; `time` is `clock.now()`
(epoch ms by default). Waits of 0 ms and waits cut short by an abort are not reported.

| Observer                                      | Attempts                                    | Waits                                         |
| --------------------------------------------- | ------------------------------------------- | --------------------------------------------- |
| `observeRetry(observer, opts?)`               | every call of `fn`                          | `backoff`: from `onRetry` to the next attempt |
| `observeHedge(observer, opts?)`               | every call of `fn` (the primary is 1)       | none                                          |
| `observeLimiter(limiter, observer, opts?)`    | one, when `fn` starts                       | `queue`: from `run` to the start of `fn`      |
| `observeKeyedLimiter(keyed, observer, opts?)` | as the limiter; `get(key)` is observed too  | `queue`                                       |
| `observeBreaker(breaker, observer, opts?)`    | one; none when the breaker refuses the call | none                                          |
| `observeMemoized(memoized, observer, opts?)`  | none                                        | none                                          |

Attributes are flat strings, numbers and booleans, ready for any OpenTelemetry API:

| Attribute                    | On                            | Value                                                                     |
| ---------------------------- | ----------------------------- | ------------------------------------------------------------------------- |
| `promisepilot.source`        | every event                   | `retry`, `hedge`, `limiter`, `keyed_limiter`, `breaker`, `cache`, `fetch` |
| `promisepilot.name`          | every event                   | the observer's `name` option, if given                                    |
| `promisepilot.key`           | every event (keyed limiter)   | `keyAttribute(key)`, only if you give one: keys may be personal data      |
| `promisepilot.breaker.state` | `start` (breaker)             | the state at the call                                                     |
| `promisepilot.cache.result`  | `start` (cache)               | `hit`, `stale`, `join` or `miss`, from `status` before the call           |
| `promisepilot.wait.kind`     | `wait`                        | `queue` or `backoff`                                                      |
| `promisepilot.attempt`       | `attempt`                     | 1-based attempt number                                                    |
| `promisepilot.attempts`      | `finish`                      | attempts started                                                          |
| `promisepilot.duration_ms`   | `wait`, `attempt`, `finish`   | measured duration (`finish`: since `start`)                               |
| `promisepilot.outcome`       | `attempt`, `finish`           | `success`, `error`, `aborted`, `timeout` or `rejected`                    |
| `error.type`                 | failed `attempt` and `finish` | the error's `name`, or a thrown `Response`'s status (`'503'`)             |
| `http.request.method`        | `start` (fetch)               | upper-case method                                                         |
| `server.address`             | `start` (fetch)               | host name of the URL (never the full URL)                                 |
| `server.port`                | `start` (fetch)               | port, `443`/`80` by default                                               |
| `http.response.status_code`  | `attempt`, `finish` (fetch)   | status of the response, when one arrived                                  |

Outcomes are classified by the error's `name`: `AbortError` is `aborted`, `TimeoutError` is
`timeout`, `BreakerOpenError` and `QueueClearedError` (refused without running) are `rejected`,
anything else is `error`. A failed event also carries the original value as `error`.

An observer is an `onEvent` function or `{ onEvent, around }`: `around(info, fn)` runs every attempt
(call `fn` and return its result), so a tracing adapter can run it inside a span's context; an
exception from `around` fails that attempt. Exceptions from `onEvent` are ignored: observation never
changes a result. Observers add no abort listeners and no timers.

**OpenTelemetry.** [`@promisepilot/otel`](https://github.com/nightlightmare/promisepilot/tree/main/packages/otel#readme)
turns these events into spans: `otelObserver()` is an observer with `around`, so every operation is
a span, every attempt a child span (your HTTP client spans nest under it), and waits are span
events.

## Timeouts that actually cancel

```ts
import { withTimeout } from 'promisepilot'

// The function gets a signal that aborts on timeout, so the request is really cancelled.
const res = await withTimeout((signal) => fetch(url, { signal }), 5000)
```

## API

### `promisepilot`

Everything below (retry, limiter, timing, breaker, batch and hedge), plus `sleep`, `withTimeout`, `anySignal`, `AbortError`, `TimeoutError`, `QueueClearedError`, `defaultClock` and the `Clock` type.

#### `sleep(ms, opts?)`

Resolves after `ms`. `opts.signal` rejects it with `AbortError` immediately and clears the timer.

#### `withTimeout(task, ms, opts?)`

`task` is a promise or a function `(signal) => Promise`. Rejects with `TimeoutError` (message from `opts.message`) if it doesn't settle within `ms`, or with `AbortError` when `opts.signal` aborts. A function task gets a signal that aborts in both cases. The task's own error is rethrown unwrapped.

#### `anySignal(...signals)`

Returns `{ signal, dispose }`: `signal` aborts as soon as any input aborts, with that input's reason; `undefined` inputs are ignored. Uses `AbortSignal.any` when available and a leak-free fallback otherwise. Call `dispose()` when done.

### `promisepilot/retry`

#### `retry(fn, opts?)`

Calls `fn({ attempt, retriesLeft, elapsed, signal })` until it resolves.

| Option           | Default        | Meaning                                                                                                                                                              |
| ---------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `retries`        | `3`            | Retries after the first attempt (up to 4 attempts).                                                                                                                  |
| `minDelay`       | `200`          | Base delay, ms.                                                                                                                                                      |
| `maxDelay`       | `30_000`       | Cap for every delay, `Retry-After` included, ms.                                                                                                                     |
| `factor`         | `2`            | Exponential factor.                                                                                                                                                  |
| `jitter`         | `'full'`       | `'full' \| 'equal' \| 'decorrelated' \| 'none'`.                                                                                                                     |
| `attemptTimeout` | none           | Time limit per attempt. A timed-out attempt fails with `TimeoutError`.                                                                                               |
| `totalTimeout`   | none           | Time limit for the whole run, pauses included. Rejects with `TimeoutError`.                                                                                          |
| `shouldRetry`    | retry all      | `(err, ctx) => boolean \| Promise<boolean>`.                                                                                                                         |
| `retryAfter`     | reads hints    | `(err) => ms \| undefined`; by default reads `Retry-After` from a thrown `Response` or `err.response`, and `retryAfter` of a `BreakerOpenError` (`0` gives no hint). |
| `onRetry`        | none           | `(err, { ...ctx, delay }) => void`, called before each pause.                                                                                                        |
| `signal`         | none           | Cancels the run: rejects with `AbortError` and aborts the running attempt.                                                                                           |
| `clock`          | `defaultClock` | Time source, for tests.                                                                                                                                              |
| `random`         | `Math.random`  | Jitter randomness, for tests.                                                                                                                                        |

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

Exports `createLimiter`, `tokenBucket`, `aimd`, `createKeyedLimiter`, `mapLimit`, `QueueClearedError`, `AbortError` and the `Limiter`, `LimiterOptions`, `RunOptions`, `RateStrategy`, `TokenBucketOptions`, `ConcurrencyStrategy`, `AimdOptions`, `KeyedLimiter` and `KeyedLimiterOptions` types.

#### `createLimiter(opts?)`

| Option        | Default        | Meaning                                                                                              |
| ------------- | -------------- | ---------------------------------------------------------------------------------------------------- |
| `concurrency` | `Infinity`     | Max tasks running at once: an integer ≥ 1 or `Infinity`; or `aimd(...)` for an adaptive limit.       |
| `rate`        | none           | `{ limit, interval }`: at most `limit` starts in any sliding `interval` (ms); or `tokenBucket(...)`. |
| `autoStart`   | `true`         | `false` creates the limiter paused; call `resume()`.                                                 |
| `clock`       | `defaultClock` | Time source for the rate limit, for tests.                                                           |

Invalid values throw `RangeError`. The returned limiter has:

- `run(fn, { priority, signal }?)`: queues `fn(signal)` and settles with its result. Higher `priority` starts first (default `0`); equal priorities keep insertion order. `fn` gets `signal`, or a never-aborting one if none is given.
- `wrap(fn, { priority }?)`: returns a function with the same signature that goes through `run`.
- `pause()` / `resume()`: stop and restart starting queued tasks; running tasks are not affected.
- `clear(reason?)`: rejects every queued task with `QueueClearedError` (`cause` is `reason`); running tasks are not affected.
- `onEmpty()`: resolves when nothing is queued. `onIdle()`: when nothing is queued or running.
- `size`: number of queued tasks. `pending`: number of running tasks.
- `concurrency`: the current limit on running tasks (it changes as tasks settle under `aimd`).
- `setConcurrency(n)`: changes the limit on the fly; raising it starts queued tasks at once. On an `aimd` limiter it switches to the fixed limit `n` for good.

Cancellation through `signal`:

- aborted before or while queued → rejects with `AbortError` and leaves the queue at once; no slot is lost;
- aborted while running → rejects with `AbortError` at once and `fn`'s signal aborts; the slot is freed when `fn` settles, so `concurrency` always bounds the work that is really running.

Many tasks can share one `signal` cheaply: the limiter adds a single `abort` listener per signal, whatever the number of tasks using it, and removes it once none of them is queued or running.

The `rate` window slides: any `interval` ms span holds at most `limit` starts. p-queue's `interval`/`intervalCap` uses fixed windows instead, which can let up to twice `intervalCap` starts through around a window boundary.

#### `tokenBucket({ capacity, refillPerSec, initial? })`

Returns a `RateStrategy` for `createLimiter({ rate })`: a token-bucket rate limit.

| Option         | Default    | Meaning                                                                  |
| -------------- | ---------- | ------------------------------------------------------------------------ |
| `capacity`     | required   | Most tokens the bucket holds (integer ≥ 1): the largest burst of starts. |
| `refillPerSec` | required   | Tokens added per second, continuously; fractions count (number > 0).     |
| `initial`      | `capacity` | Tokens when a limiter is created (number in `[0, capacity]`).            |

Invalid values throw `RangeError` from `tokenBucket()`.

- Every task start takes one token. Tasks waiting for a slot, paused, cancelled or cleared take none.
- In any span of `t` ms, at most `capacity + refillPerSec · t / 1000` tasks start.
- The strategy is a spec, not shared state: each limiter that gets it creates its own bucket, with `initial` tokens at its creation, refilling from then on. Share one limiter to share one bucket.
- `RateStrategy`'s call shape is internal and may change; create strategies with `tokenBucket`.

#### `aimd(opts?)`

Returns a `ConcurrencyStrategy` for `createLimiter({ concurrency })`: an adaptive limit.

| Option       | Default                    | Meaning                                                               |
| ------------ | -------------------------- | --------------------------------------------------------------------- |
| `min`        | `1`                        | Lowest limit (integer ≥ 1).                                           |
| `max`        | `64`                       | Highest limit (integer ≥ `min`, or `Infinity`).                       |
| `initial`    | `min`                      | Limit when a limiter is created (integer in `[min, max]`).            |
| `decrease`   | `0.5`                      | Factor applied on overload (number in `[0, 1)`; `0` drops to `min`).  |
| `isOverload` | `retryOn.status(429, 503)` | `(err) => boolean`: which task errors mean the backend is overloaded. |

Invalid values throw `RangeError` from `aimd()`.

- Additive increase: every successful task adds `1 / current` to the limit, so a full round of `current` successes adds 1, never above `max`. The limit stays an integer.
- Multiplicative decrease: an overload error sets the limit to `max(min, floor(current · decrease))`, at most once per in-flight generation. Tasks that started before the last decrease cannot decrease it again, so a burst of concurrent overload errors decreases it once; a task started after it can.
- Other errors change nothing. A throwing `isOverload` counts as an overload and the task rejects with what it threw.
- A decrease never stops running tasks: new tasks start only when fewer than the new limit run, so `pending` can exceed `concurrency` for a while.
- What counts is what the task function does: a task whose `signal` aborted while it ran still counts when its function settles. Tasks that never started count for nothing.
- `setConcurrency(n)` detaches the strategy for good: tasks that settle later no longer change the limit.
- The strategy is a spec, not shared state: each limiter that gets it (each key of a keyed limiter too) starts at `initial` and adapts on its own. `ConcurrencyStrategy`'s call shape is internal and may change; create strategies with `aimd`.

#### `createKeyedLimiter(opts?)`

Gives every key its own limiter, created on demand with the same options: all `createLimiter` options, plus:

| Option        | Default  | Meaning                                                                               |
| ------------- | -------- | ------------------------------------------------------------------------------------- |
| `maxKeys`     | `1000`   | Most keys kept (integer ≥ 1 or `Infinity`); over it, idle keys are dropped LRU first. |
| `idleTimeout` | `60_000` | Ms after which an idle key is dropped (number ≥ 0 or `Infinity`: never drop by time). |

Invalid values, including invalid limiter options, throw `RangeError` from `createKeyedLimiter()`. Keys are compared like `Map` keys (`SameValueZero`), so any value can be a key; the `Key` type parameter defaults to `string`. The returned keyed limiter has:

- `run(key, fn, { priority, signal }?)`: `run` on `key`'s limiter. An already aborted `signal` rejects with `AbortError` without creating the key.
- `get(key)`: `key`'s `Limiter`, created on demand; use it to `pause`, `setConcurrency`, `onIdle` and so on for that key.
- `delete(key)`: rejects the key's queued tasks with `QueueClearedError`, like `clear()`, and forgets the key; running tasks finish on the forgotten limiter. The next use of the key creates a new limiter.
- `size`: number of live keys.

Dropping keys:

- Only idle keys (nothing queued or running) are dropped. A busy key is never dropped, so `size` can exceed `maxKeys` until keys become idle; then the least recently used idle ones go.
- A key's idle time counts from when its last task settled or `get(key)` was last called; `run` and `get` both count as use for `maxKeys`.
- Tasks run through `get(key).run(...)` keep the key from being dropped while they run, but the keyed limiter only notices them at its next call; prefer `run(key, ...)`.
- Expired keys are dropped at the next call of `run`, `get` or `size`, never by a timer: an idle keyed limiter holds no timer and does not keep the process alive. In the meantime at most `maxKeys` idle limiters stay in memory.
- A dropped key's limiter is forgotten with its state: the next use creates a fresh limiter (not paused, with the original `concurrency` and a fresh rate state).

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

### `promisepilot/cache`

Exports `memoizeAsync`, `AbortError` and the `MemoizeOptions`, `MemoizedFn` and `CacheStatus`
types. Not re-exported from `promisepilot`.

#### `memoizeAsync(fn, opts?)`

Calls `fn(...args, signal)` once per key and remembers successful results. `fn` may leave out the
`signal` parameter (as with `debounceAsync`); a function with optional or rest parameters must
declare it.

| Option                 | Default                | Meaning                                                                                                    |
| ---------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `key`                  | `JSON.stringify(args)` | `(...args) => unknown`: any `Map` key (compared with SameValueZero), so `(user) => user` keys by identity. |
| `ttl`                  | `Infinity`             | How long a result is **fresh** after its call settled, ms.                                                 |
| `staleWhileRevalidate` | `0`                    | How long after `ttl` a result is served **stale** while one background refresh runs, ms.                   |
| `maxKeys`              | `1000`                 | Most settled keys kept (an integer ≥ 1 or `Infinity`); over it, least recently used are dropped.           |
| `clock`                | `Date.now`             | Time source, for tests; only `now()` is used.                                                              |

Invalid options throw `RangeError` (`Invalid ttl`, …) from `memoizeAsync()`. A call of the
returned function (`MemoizedFn`), `(...args, signal?)`:

- rejects with `AbortError` before anything else when `signal` is already aborted;
- rejects with the error when the key cannot be computed (a throwing `key`, `JSON.stringify` of a
  `bigint` or a cycle); it never throws synchronously;
- with a **fresh** value, resolves with it; with a **stale** one, resolves with it at once and
  starts one background refresh unless a call for the key is in flight; with a call in flight,
  joins it; otherwise (missing or **expired**) calls `fn` with this caller's arguments;
- counts as use of the key; so does the end of the key's call when the key keeps a value.

Callers that wait for one call are its **waiters**. A waiter whose signal aborts rejects with
`AbortError` at once (its listener removed); when no waiter is left, the call's signal aborts with
the last waiter's `AbortError`, the key is released and the call's late result ignored. Callers
without a signal and background refreshes never leave. Errors are never cached; a failed
background refresh is swallowed and keeps the stale value until it expires. Settled keys over
`maxKeys` are dropped least recently used first when a call settles; keys with a call in flight
never are, so `size` may exceed `maxKeys` while calls are in flight. Expired keys are dropped on
use, by a sweep at most once per `ttl + staleWhileRevalidate` ms, and by `size`. `this` is not
forwarded. Members:

- `delete(...args)`: forgets the key's value and call in flight; waiters still get that call's
  result, which is not stored. A background refresh nobody waits for is aborted with `AbortError`.
- `clear()`: `delete` for every key.
- `status(...args)`: `'fresh'`, `'stale'` (also while its refresh runs), `'pending'` (a call would
  join the call in flight) or `undefined` (a call would call `fn`). Touches nothing.
- `size`: number of live entries (fresh, stale, in flight).

A trailing `AbortSignal` passed to `delete` or `status` is ignored, like in a call.

### `promisepilot/breaker`

Exports `createBreaker`, `BreakerOpenError`, `AbortError` and the `Breaker`, `BreakerOptions` and `BreakerState` types.

#### `createBreaker(opts?)`

| Option             | Default            | Meaning                                                                                                                                                                  |
| ------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `failureThreshold` | `5`                | Consecutive failures that open the breaker (integer ≥ 1). A success resets the count.                                                                                    |
| `resetTimeout`     | `30_000`           | Time in ms the breaker stays open before it becomes half-open (finite, ≥ 0).                                                                                             |
| `halfOpenMax`      | `1`                | Trial calls let through while half-open (integer ≥ 1). All must succeed to close.                                                                                        |
| `isFailure`        | all but AbortError | `(err) => boolean`. Errors it rejects are neutral: neither a failure nor a success. Default: every error except one named `'AbortError'` (ours or an aborted `fetch`'s). |
| `clock`            | `defaultClock`     | Time source, for tests (only `now()` is used).                                                                                                                           |

Invalid values throw `RangeError`. The returned breaker has:

- `run(fn, { signal }?)`: calls `fn(signal)` and settles with its result. When the breaker is open, or half-open with every trial place taken, it rejects at once with `BreakerOpenError` and `fn` is not called. `fn` gets `signal`, or a never-aborting one if none is given; the breaker leaves reacting to it to `fn` (it adds no abort listener and does not reject early).
- `wrap(fn)`: returns a function with the same signature that goes through `run`.
- `state`: `'closed'`, `'open'` or `'half-open'`.
- `subscribe(cb)`: calls `cb(state)` on every state change and returns an unsubscribe function. Listeners are isolated: one that throws does not stop the others (its error is rethrown in a microtask).
- `reset()`: forces closed and clears the counters; calls still in flight no longer count.

How the states work:

- **closed**: calls run. `failureThreshold` consecutive failures → open.
- **open**: calls reject with `BreakerOpenError`. Its `retryAfter` is the time in ms until half-open. After `resetTimeout` the breaker becomes half-open; this happens when `state` is read or `run` is called, so an open breaker keeps no timer alive.
- **half-open**: up to `halfOpenMax` trial calls run; other calls reject with `BreakerOpenError` with `retryAfter: 0`. All trials succeed → closed; any trial fails → open again with a fresh `resetTimeout`. A neutral trial frees its place for another one.

Calls only count in the state they started in: failures that settle after the breaker opened don't restart `resetTimeout`, and calls started before a `reset()` are ignored.

### `promisepilot/batch`

Exports `batch`, `AbortError` and the `BatchedFn` and `BatchOptions` types.

#### `batch(loadMany, opts?)`

Returns `load(key, { signal }?)`, which loads `key` through the next batch, and `load.flush()`, which dispatches the pending batch now. `loadMany(keys, signal)` is called once per batch with distinct keys and returns either an array of values aligned with `keys` or a `Map` from key to value.

| Option    | Default        | Meaning                                                                                                                                          |
| --------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `maxSize` | `100`          | Distinct keys per batch (integer ≥ 1 or `Infinity`). The call that fills a batch dispatches it at once.                                          |
| `maxWait` | `0`            | ms from a batch's first call to its dispatch (finite, ≥ 0). `0` dispatches on the next macrotask, like DataLoader. Later calls do not extend it. |
| `key`     | the key itself | `(key) => unknown`: identity for dedupe within a batch, compared with SameValueZero. The first caller's key is the one sent to `loadMany`.       |
| `clock`   | global timers  | Timer source for `maxWait`, for tests.                                                                                                           |

Invalid values throw `RangeError`. Results:

- Callers of the same key in one batch share its result. Nothing is cached across batches; wrap `load` in `dedupe` with a `ttl` for that.
- An `Error` in place of a value rejects that key's callers only. A key missing from a `Map` rejects its callers with `Error('batch: no result for a key')`.
- An array of the wrong length (or a result that is neither an array nor a `Map`) rejects every caller of the batch with a `TypeError`; so does a `loadMany` that rejects or throws, with its error.

Cancellation:

- An already aborted `signal` rejects with `AbortError` at once; the key never joins a batch.
- A caller aborted before dispatch rejects at once and leaves the batch (its key too, if no other caller waits for it). A batch left empty is never dispatched.
- A caller aborted after dispatch rejects at once. The `signal` given to `loadMany` aborts only when every caller of that batch has aborted.
- Every abort listener is removed when its caller settles.

### `promisepilot/hedge`

Exports `hedge`, `hedged`, `AbortError` and the `HedgeOptions` and `PercentileDelay` types.

#### `hedge(fn, opts)`

Calls `fn(signal)` (the **primary**) and, while no attempt has succeeded, calls it again (a
**hedge**) `delay` ms after the previous attempt started, up to `maxHedges` times. Every attempt
gets its own signal.

| Option      | Default                       | Meaning                                                                                                                    |
| ----------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `delay`     | required                      | ms before each next hedge (finite, ≥ 0; `0` hedges on the next timer tick), or `{ percentile, window?, initial }` (below). |
| `maxHedges` | `1`                           | Extra attempts (integer ≥ 0; `0` never hedges).                                                                            |
| `signal`    |                               | Aborts the call and every running attempt.                                                                                 |
| `clock`     | `Date.now`, the global timers | Time source, for tests.                                                                                                    |

- The first success wins; the attempts still running are aborted with `AbortError('Another attempt won')`. The winner's signal is never aborted, so a `fetch` response body stays readable.
- A failed attempt (a rejection or a synchronous throw) does not stop the others. Once every started attempt has failed, the call rejects with the primary's error and no further hedge starts.
- An already aborted `signal` rejects with `AbortError` without calling `fn`. A later abort rejects at once, clears the hedge timer and aborts every running attempt. The abort listener is removed when the call settles, and late results or rejections of losers are ignored.
- `hedge` keeps no history: with a percentile delay it always waits `initial`.
- Invalid options reject with `RangeError` without calling `fn`.

#### `hedged(fn, opts)`

Returns a function with `fn`'s arguments (minus the trailing signal) whose every call is hedged
like `hedge`. `opts` are those of `hedge` without `signal`; invalid ones throw `RangeError`.

With `delay: { percentile, window = 100, initial }`, the function records the latency of every call's
winning attempt (from that attempt's start to its success) in a ring buffer of the latest `window`
latencies, shared by all its calls. Until `window / 5` are recorded it waits `initial` ms; then it
waits the `percentile` (0–100, nearest rank: `95` is p95, `100` the slowest) of the buffer, read
whenever a hedge is scheduled. Failed and aborted calls record nothing.

### `promisepilot/observe`

Exports `observeRetry`, `observeHedge`, `observeLimiter`, `observeKeyedLimiter`, `observeBreaker`,
`observeMemoized` and the `PilotEvent`, `PilotAttributes`, `OnEvent`, `Observer`, `AttemptInfo`
and `ObserveOptions` types. It is not re-exported from `promisepilot`. See [Observability](#observability) for the event
model.

```ts
interface PilotEvent {
  type: 'start' | 'wait' | 'attempt' | 'finish'
  id: number // operation id, unique per process
  time: number // clock.now() when it happened (ended)
  error?: unknown // failed attempt or finish
  attributes: PilotAttributes // Record<string, string | number | boolean>
}
type Observer = OnEvent | { onEvent: OnEvent; around?: <T>(info: AttemptInfo, fn: () => T) => T }
interface AttemptInfo {
  id: number
  attempt: number
  attributes: PilotAttributes
}
interface ObserveOptions {
  name?: string
  clock?: Clock
} // clock: only now() is used
```

#### `observeRetry(observer, opts?)` and `observeHedge(observer, opts?)`

Return functions with the exact signatures of `retry` and `hedge`. Retry: the caller's `onRetry`
still runs; an attempt cut by `attemptTimeout` ends `timeout` when the timeout hits, even if `fn`
ignores its signal. Hedge: losers still running when an attempt wins end `aborted` (before
`finish`).

#### `observeLimiter(limiter, observer, opts?)`, `observeKeyedLimiter(keyed, observer, opts?)`, `observeBreaker(breaker, observer, opts?)`

Return drop-in instances: `run` is observed, `wrap` (and a keyed limiter's `get(key)`) go through it,
and every other member, getters included, is the instance's own. `observeKeyedLimiter` takes
`keyAttribute?: (key) => string | undefined` to emit `promisepilot.key`.

- A task aborted while queued, a call with an already aborted signal and a call the breaker refuses
  emit `start` and `finish` only.
- An attempt still running when its operation settles (a running limiter task whose signal aborts,
  a hedge loser) ends with it; its late result is ignored.

#### `observeMemoized(memoized, observer, opts?)`

Returns a drop-in `MemoizedFn` (from [`promisepilot/cache`](#promisepilotcache)) of the same type:
every call is an operation with source `cache` and no attempts or waits. Its `start` carries
`promisepilot.cache.result`, read from `memoized.status(...args)` just before the call (without the
caller signal): `'fresh'` → `hit`, `'stale'` → `stale`, `'pending'` → `join`, `undefined` → `miss`
(also when the key cannot be computed: the call then rejects with that error). `finish` carries the
outcome and duration; a caller abort, or an already aborted signal, finishes `aborted`. Background
refreshes are not reported (no caller waits for them). `delete`, `clear`, `status` and a live
`size` are the original's. It does not import `memoizeAsync`.

```ts
import { memoizeAsync } from 'promisepilot/cache'
import { observeMemoized } from 'promisepilot/observe'

const getUser = observeMemoized(memoizeAsync(fetchUser, { ttl: 60_000 }), log, { name: 'users' })
```

### `promisepilot/distributed`

Exports `createDistributedLimiter`, `memoryRateStore`, `AbortError` and the `DistributedLimiter`,
`DistributedLimiterOptions`, `RateRule`, `RateStore`, `Runner` and `Clock` types. Not re-exported
from `promisepilot`.

#### `createDistributedLimiter(opts)`

| Option     | Default                       | Meaning                                                                   |
| ---------- | ----------------------------- | ------------------------------------------------------------------------- |
| `store`    | required                      | The `RateStore` every process shares.                                     |
| `limit`    | required                      | Starts per window per key (integer ≥ 1).                                  |
| `interval` | required                      | Window length in ms (finite, > 0).                                        |
| `prefix`   | `'promisepilot:'`             | Prepended to every key in the store.                                      |
| `failOpen` | `false`                       | Run tasks when the store fails, instead of rejecting with its error.      |
| `clock`    | `Date.now`, the global timers | Timers for the waits the store returns, for tests (the store keeps time). |

Invalid `limit` or `interval` throw `RangeError` from `createDistributedLimiter()`. The returned
limiter has:

- `run(key, fn, { signal }?)`: waits until the store records a start for `prefix + key`, then calls
  `fn(signal)` and settles with its result. `fn` gets `signal`, or one that never aborts.
- `get(key)`: a `Runner` (`{ run(fn, { signal }?) }`) bound to `key`.

Waiting:

- Per key, callers wait in FIFO order; only the first (the **head**) calls `store.take`. `0` starts
  the head's task and the next caller asks at once; a wait of `w` ms sets one timer, then the head
  asks again. No jitter.
- Nothing is kept for a key nobody waits for: no timer, no queue. An idle limiter holds no timer.
- An already aborted `signal` rejects with `AbortError` without touching the store. A later abort
  while waiting rejects at once and leaves the queue; if the head aborts while its `take` is in
  flight and the store records a start, that start goes to the next caller (or is lost if there is
  none, which errs on the side of the remote quota). Once `fn` has been called, the abort is up to
  `fn` and its signal. Each waiting caller has one `abort` listener, removed when it leaves the
  queue.
- A store error rejects the head with that error, or runs it with `failOpen: true`; the next caller
  then asks the store again.

#### `memoryRateStore({ clock }?)`

A `RateStore` in memory: the sliding window of `{ limit, interval }` per key on `clock` (default:
`Date.now`). For tests (with `createManualClock`) and single-process use. Keys whose last start
expired are dropped by a sweep on `take`, at most once per `interval`; no timer runs.

#### `RateStore`

To write your own store, implement `take(key, { limit, interval }): Promise<number>`: atomically,
when fewer than `limit` starts were recorded for `key` in the last `interval` ms, record one and
resolve `0`; otherwise record nothing and resolve the ms until a start may happen.

### `promisepilot/fetch`

Exports `createFetch`, the `Fetch`, `FetchOptions`, `RequestMeta`, `Runner`, `RetryOptions` and
`Observer` types, and `AbortError`, `RetryError` and `TimeoutError`. It is not re-exported from
`promisepilot`. See [Wrapped fetch](#wrapped-fetch).

```ts
type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
interface RequestMeta {
  method: string
  url: URL
  headers: Headers
} // method in upper case
interface Runner {
  run<T>(fn: (signal: AbortSignal) => Promise<T>, opts?: { signal?: AbortSignal }): Promise<T>
}
interface FetchOptions {
  fetch?: Fetch // default globalThis.fetch, read at every call
  retry?: false | (Omit<RetryOptions, 'signal'> & { methods?: string[]; statuses?: number[] })
  timeout?: number // ms per attempt, until the response headers
  limiter?: Runner | ((request: RequestMeta) => Runner | undefined)
  dedupe?: boolean | { key?: (request: RequestMeta) => string } // default false
  onEvent?: Observer
  name?: string // promisepilot.name of its events
  clock?: Clock
}
function createFetch(opts?: FetchOptions): Fetch
```

With `dedupe`, a joined caller's own signal does not abort its body after the call resolved; call
`res.body?.cancel()` to stop reading. Callers joined by dedupe add no events of their own.

## Testing your code

Every function that waits takes a `clock` option. Pass the manual clock from `promisepilot/testing` and drive time yourself, without global fake timers:

```ts
import { createLimiter, debounceAsync, retry } from 'promisepilot'
import { createManualClock } from 'promisepilot/testing'

const clock = createManualClock()
const limiter = createLimiter({ rate: { limit: 1, interval: 1000 }, clock })

const first = limiter.run(task)
const second = limiter.run(task)
await clock.advance(1000) // the second task starts at t = 1000

const search = debounceAsync(fetchResults, 300, { clock })
const results = search('query')
await clock.advance(300) // the debounced call runs now

// Run retry pauses to completion; `random` makes jitter deterministic.
const done = retry(flakyTask, { clock, random: () => 0.5 })
await clock.runAll()
```

Always `await` `advance` and `runAll`: between timers they let pending promise callbacks run, so a follow-up timer (the next retry pause, the next queued task) is scheduled and fires within the same call when it is due.

### `promisepilot/testing`

Exports `createManualClock` and the `ManualClock`, `ManualClockOptions` and `Clock` types. It is not re-exported from `promisepilot`, so it never ends up in production bundles.

#### `createManualClock(opts?)`

Returns a `ManualClock`: a `Clock` whose time starts at `opts.now` (default `0`) and only moves when you say so.

- `advance(ms)`: moves time forward by `ms` (finite, ≥ 0, else `RangeError`), firing every timer due on the way in due-time order (scheduling order on ties), with `now()` at each timer's due time. Returns a promise; rejects with the error a timer throws.
- `runAll()`: fires every scheduled timer, including the ones they schedule, until none is left; time ends at the last one. Rejects after 10 000 timers, so a timer that keeps rescheduling itself fails the test instead of hanging it.
- `timers`: number of timers scheduled and not yet fired or cleared; `0` means nothing was left behind.
- `now()`, `setTimeout(fn, ms)`, `clearTimeout(id)`: the `Clock` interface. Negative and `NaN` delays count as `0`.

The clock yields to the real event loop (`setImmediate`, or `setTimeout(0)` where it is missing), so don't combine it with global fake timers. It only drives the timers of functions you pass it to.

## Migrating

Before/after examples from the codemod's tests: [migration guide](https://nightlightmare.github.io/promisepilot/migrate/).

```sh
npx @promisepilot/migrate src
```

[`@promisepilot/migrate`](https://github.com/nightlightmare/promisepilot/tree/main/packages/migrate#readme) is a codemod (on jscodeshift) that rewrites `p-retry`, `p-limit`, `p-throttle` and `p-debounce` code to promisepilot. It rewrites a construct only when the result behaves the same, writes old defaults out explicitly, and leaves everything else as it was with a `// TODO(promisepilot-migrate): …` comment, so nothing changes behaviour silently. Commit first (it refuses to write to a dirty git tree), try `--dry`, then install `promisepilot`, run your formatter and resolve the TODOs its summary lists.

promisepilot is an independent library, not a fork or a drop-in replacement of the packages below. Its functions cover the same jobs with different defaults and a shared cancellation model, so moving over is mostly mechanical but worth a look at the notes.

| From                                                      | To                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------ |
| `pRetry(fn, { retries })`                                 | `retry(fn, { retries })`                                                 |
| `pTimeout(promise, { milliseconds })`                     | `withTimeout(promise, milliseconds)`                                     |
| `delay(ms)`                                               | `sleep(ms)`                                                              |
| `pLimit(4)(fn)`                                           | `createLimiter({ concurrency: 4 }).run(fn)`                              |
| `new PQueue({ concurrency, intervalCap, interval })`      | `createLimiter({ concurrency, rate: { limit: intervalCap, interval } })` |
| `pMap(items, fn, { concurrency })`                        | `mapLimit(items, concurrency, fn)`                                       |
| `pThrottle({ limit, interval })(fn)`                      | `createLimiter({ rate: { limit, interval } }).wrap(fn)`                  |
| `pDebounce(fn, 300)` or `debounce(asyncFn, 300)` (lodash) | `debounceAsync(fn, 300)`                                                 |

### From `p-retry`

```ts
// Before
import pRetry, { AbortError } from 'p-retry'
await pRetry((attempt) => getReport(attempt), { retries: 5, minTimeout: 500, onFailedAttempt })

// After
import { retry, StopRetry } from 'promisepilot'
await retry(({ attempt, signal }) => getReport(attempt, { signal }), {
  retries: 5,
  minDelay: 500,
  jitter: 'none',
  onRetry,
})
```

| `p-retry`                                      | promisepilot                                                                                  |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `retries` (default `10`)                       | `retries` (default `3`)                                                                       |
| `minTimeout` (default `1000`)                  | `minDelay` (default `200`)                                                                    |
| `maxTimeout` (default `Infinity`)              | `maxDelay` (default `30_000`)                                                                 |
| `factor` (default `2`)                         | `factor` (default `2`)                                                                        |
| `randomize: false` (default) / `true`          | `jitter: 'none'` / `'full'` (default), `'equal'` or `'decorrelated'`                          |
| `maxRetryTime`                                 | `totalTimeout` (rejects with `TimeoutError` and also stops a running attempt)                 |
| `shouldRetry({ error, attemptNumber, … })`     | `shouldRetry(error, { attempt, retriesLeft, elapsed })`                                       |
| `onFailedAttempt({ error, attemptNumber, … })` | `onRetry(error, { attempt, retriesLeft, elapsed, delay })`, only when another attempt follows |
| `throw new AbortError(error)`                  | `throw new StopRetry(message, { cause: error })`                                              |
| `signal`                                       | `signal`; the attempt also gets a `signal` that aborts with the run                           |
| `input(attemptNumber)`                         | `fn({ attempt, retriesLeft, elapsed, signal })`                                               |
| rejects with the last error                    | rejects with `RetryError` (`attempts`, last error as `cause`) when retries run out            |

Other differences: promisepilot retries every error unless `shouldRetry` says otherwise (p-retry never retries non-network `TypeError`s; use `shouldRetry: retryOn.network()` for network errors only), honours `Retry-After`, and has `attemptTimeout`. `retryable(fn, opts)` wraps a function once instead of calling `pRetry` at every call site.

`npx @promisepilot/migrate --only p-retry src` does this rewrite, writing p-retry's defaults out (`retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none'`) so the delays stay the same; its [README](https://github.com/nightlightmare/promisepilot/tree/main/packages/migrate#p-retry) lists every mapping and TODO.

### From `p-limit`

```ts
// Before
import pLimit from 'p-limit'
const limit = pLimit(4)
await Promise.all(urls.map((url) => limit(() => fetch(url))))

// After
import { createLimiter } from 'promisepilot'
const limiter = createLimiter({ concurrency: 4 })
await Promise.all(urls.map((url) => limiter.run((signal) => fetch(url, { signal }))))
```

- `limit(fn, ...args)` → `limiter.run(() => fn(...args))`, or wrap once: `const limited = limiter.wrap(fn)`.
- `limit.activeCount` → `limiter.pending`; `limit.pendingCount` → `limiter.size`.
- `limit.clearQueue()` → `limiter.clear()`; the cleared tasks reject with `QueueClearedError` instead of staying pending forever.
- `limit.concurrency = n` → `limiter.setConcurrency(n)`; reading `limit.concurrency` → `limiter.concurrency`.
- `limit.map(items, fn)` → `mapLimit(items, 4, fn)`, which also takes async iterables and a `signal`.
- `limitFunction(fn, { concurrency })` → `createLimiter({ concurrency }).wrap(fn)`.
- `npx @promisepilot/migrate --only p-limit src` makes these rewrites for you (`limit.map` becomes `Promise.all(Array.from(items, …limiter.run…))`, which shares the limiter's limit as `limit.map` did).

### From `p-queue`

```ts
// Before
import PQueue from 'p-queue'
const queue = new PQueue({ concurrency: 2, intervalCap: 10, interval: 1000 })
await queue.add(() => fetch(url), { priority: 1 })

// After
import { createLimiter } from 'promisepilot'
const limiter = createLimiter({ concurrency: 2, rate: { limit: 10, interval: 1000 } })
await limiter.run((signal) => fetch(url, { signal }), { priority: 1 })
```

- `add(fn, { priority, signal })` → `run(fn, { priority, signal })`; `fn` gets the signal in both.
- `addAll(fns)` → `Promise.all(fns.map((fn) => limiter.run(fn)))`.
- `pause()` / `start()` → `pause()` / `resume()`; `autoStart` is the same option.
- `clear()` → `clear(reason?)`, which rejects the queued tasks with `QueueClearedError` (p-queue leaves their promises pending).
- `onEmpty()`, `onIdle()`, `size` and `pending` keep their names and meaning.
- `queue.concurrency = n` → `limiter.setConcurrency(n)`; reading `queue.concurrency` → `limiter.concurrency`.
- `timeout` → wrap the task: `limiter.run((signal) => withTimeout((s) => task(s), 5000, { signal }))`.
- Rate limit: p-queue's default fixed windows can start up to `2 × intervalCap` tasks around a window boundary; promisepilot always uses a sliding window, like `new PQueue({ …, strict: true })`, so it may start some tasks a little later. `carryoverIntervalCount` has no equivalent: the window counts starts, not running tasks.
- Events (`active`, `completed`, `error`, …) and `onSizeLessThan` have no equivalent yet.

### From `p-debounce` and `p-throttle`

```ts
// Before
import pDebounce from 'p-debounce'
const search = pDebounce((query: string) => api.search(query), 300)

// After
import { debounceAsync } from 'promisepilot'
const search = debounceAsync(
  (query: string, signal: AbortSignal) => api.search(query, { signal }),
  300,
)
```

- `pDebounce(fn, wait, { before: true })` → `debounceAsync(fn, wait, { leading: true })`.
- Unlike `p-debounce`, a newer invocation aborts the one still running, so a slow stale response can't resolve your callers. Take the `signal` as the last parameter and pass it on to really cancel the request; a function that doesn't need it can leave it out.
- `pDebounce.promise(fn)` (share the running call) → `dedupe(fn, { key: () => '' })`.
- `p-throttle` queues every call and limits how many start per interval; that is a rate limit, so use `createLimiter({ rate: { limit, interval } }).wrap(fn)`. `throttleAsync` is different: calls inside the interval are merged into one trailing invocation and share its result. `throttled.abort()` → `limiter.clear()`.

## Comparison

How promisepilot and the libraries it replaces handle size, cancellation, listener leaks and
composition, measured by a script in this repository on every CI run (ADR 42). Each cell is a
measurement; the scenarios are in
[`packages/promisepilot/bench/compare/`](./packages/promisepilot/bench/compare/).
The same tables with the method, on the docs site: [comparison](https://nightlightmare.github.io/promisepilot/comparison/).

<!-- comparison:start -->
<!-- Generated by `pnpm --filter promisepilot compare --write` (packages/promisepilot/bench/compare/); do not edit by hand. -->

| Job         | Library                               |                      Size | `AbortSignal` | Abort while waiting | Listeners left | Composition |
| ----------- | ------------------------------------- | ------------------------: | ------------- | :-----------------: | -------------: | :---------: |
| Retry       | promisepilot `retry`                  |                   1.21 kB | per call      |          ✓          |              0 |             |
| Retry       | `p-retry`                             |                   1.76 kB | per call      |          ✓          |              0 |             |
| Concurrency | promisepilot `createLimiter`          |                   1.25 kB | per call      |          ✓          |              0 |     3/3     |
| Concurrency | `p-limit`                             |                   0.80 kB | no¹           |          —          |              — |     2/3     |
| Concurrency | `p-queue`                             |                   3.40 kB | per call      |          ✓          |              0 |     3/3     |
| Concurrency | `bottleneck`                          | 14.61 kB (light: 6.95 kB) | no²           |          —          |              — |     1/3     |
| Rate limit  | promisepilot `createLimiter` (`rate`) |                   1.25 kB | per call      |          ✓          |              0 |             |
| Rate limit  | `p-throttle`                          |                   1.42 kB | per instance³ |          ✗          |              1 |             |
| Rate limit  | `bottleneck`                          | 14.61 kB (light: 6.95 kB) | no²           |          —          |              — |             |
| Debounce    | promisepilot `debounceAsync`          |                   0.78 kB | no⁴           |          —          |              — |             |
| Debounce    | `p-debounce`                          |                   0.59 kB | per instance⁵ |          ✗          |              0 |             |
| Memoize     | promisepilot `memoizeAsync`           |                   0.96 kB | per call      |          ✓          |              0 |     3/3     |
| Memoize     | `p-memoize`                           |                   0.85 kB | no⁶           |          —          |              — |      —      |

- **Size**: min+gzip of the typical import, bundled by `size-limit`.
- **`AbortSignal`**: whether a call takes a signal, or only the function or queue it goes through.
- **Abort while waiting**: an abort during a queue, rate-limit, backoff or debounce wait rejects before the wait ends, the task never runs, and the next task still runs. Memoize: one of two callers sharing a call aborts; it rejects at once, and the other still gets the value.
- **Listeners left**: `abort` listeners left on one long-lived signal after 10 000 operations.
- **Composition**: concurrency rows: retry around a limited call of the same family; how many of the backoff, the queued attempt and the running attempt one outer abort stops. Memoize: `latest` around the memoized function; whether a newer call rejects the older caller at once, leaves a call another caller still waits for running, and cancels a call nobody waits for any more.
- **—**: no signal for the operation.

¹ `p-limit` takes no signal; `limit.clearQueue()` drops every queued task.

² `bottleneck` takes no signal; `limiter.stop()` drops every waiting job of the limiter, and a job `expiration` fails a job that runs too long.

³ `p-throttle` takes one signal per throttle: aborting it rejects every pending call of every function it throttles. It adds one `abort` listener per signal and removes it when the signal aborts or the throttled functions are garbage-collected.

⁴ `debounceAsync` takes no caller signal: `debounced.cancel()` rejects every waiting caller, and `fn` gets a signal that aborts when its invocation is superseded or cancelled.

⁵ `p-debounce` takes one signal per debounced function: aborting it rejects every waiting call, and every later call rejects at once.

⁶ `p-memoize` takes no signal: a caller cannot leave a shared call, and the call is never cancelled; `pMemoizeClear(memoized)` empties the cache.

Node 24; `bottleneck` 2.19.5, `p-debounce` 6.0.0, `p-limit` 7.3.3, `p-memoize` 9.0.0, `p-queue` 10.0.0, `p-retry` 9.0.0, `p-throttle` 8.1.1; promisepilot from this commit's build. Method and details: [docs/benchmarks.md](./docs/benchmarks.md#comparison).
<!-- comparison:end -->

## Benchmarks

On 100 000 micro-tasks the limiter is as fast as `p-limit` and 2–4× faster than `p-queue`; `bottleneck` took 3–4 ms per task in the same run (300–410 s per 100 000), about 1 000× the limiter's time. A successful `retry` call adds about 0.5 µs. Numbers and method: [docs/benchmarks.md](./docs/benchmarks.md). Run them with `pnpm --filter promisepilot bench` (the core lives in `packages/promisepilot` of a pnpm workspace).

On the docs site, with every recorded run: [benchmarks](https://nightlightmare.github.io/promisepilot/benchmarks/).

## More from nightlightmare

<!-- more-from:start -->

- [llmmend](https://github.com/nightlightmare/llmmend): repair JSON and parse streams from any LLM provider (TypeScript and Python)
- [frontstash](https://github.com/nightlightmare/frontstash): typed browser storage, CSV and XLSX export that opens correctly in Excel, downloads
- [russkit](https://github.com/nightlightmare/russkit): Russian requisites, amounts in words, plurals, phones and name declension (TypeScript and Python)

<!-- more-from:end -->

## License

MIT © nightlightmare
