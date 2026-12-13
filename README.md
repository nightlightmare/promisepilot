# 🧭 promisepilot

[![npm](https://img.shields.io/npm/v/promisepilot)](https://www.npmjs.com/package/promisepilot)
[![bundle size](https://img.shields.io/bundlejs/size/promisepilot)](https://bundlejs.com/?q=promisepilot)
[![CI](https://github.com/nightlightmare/promisepilot/actions/workflows/ci.yml/badge.svg)](https://github.com/nightlightmare/promisepilot/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/promisepilot)](./LICENSE)
![zero deps](https://img.shields.io/badge/dependencies-0-brightgreen)

**Retry, timeouts and cancellation with one coherent API built around `AbortSignal`.** Zero dependencies, about 1.8 kB min+gzip, runs everywhere.

```sh
npm install promisepilot
```

Works in Node 20+, Bun, Deno, browsers and Workers. ESM and CommonJS, fully typed.

> **Status: v0.1.** This release ships the core primitives and retry. The rate limiter, concurrency
> queue, async debounce/throttle, `latest` and `dedupe` are planned for the next releases.

## Why

You probably have `p-retry`, a hand-written `sleep` and a `withTimeout` helper in the same project. They don't share cancellation semantics, some leave abort listeners behind on long-lived signals, and a timeout usually doesn't cancel the work it gave up on. `promisepilot` replaces them with primitives that share one model:

- **`AbortSignal` everywhere.** Every function takes a `signal`; every wait (backoff, timeout, sleep) stops immediately when it aborts, and every listener is removed when the operation settles.
- **Composable.** Wrappers return functions with the same signature.
- **Predictable errors.** `AbortError`, `TimeoutError`, `RetryError` (with every attempt) and `StopRetry`.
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

## Timeouts that actually cancel

```ts
import { withTimeout } from 'promisepilot'

// The function gets a signal that aborts on timeout, so the request is really cancelled.
const res = await withTimeout((signal) => fetch(url, { signal }), 5000)
```

## API

### `promisepilot`

Everything below, plus `sleep`, `withTimeout`, `anySignal`, `AbortError`, `TimeoutError`, `QueueClearedError`, `defaultClock` and the `Clock` type.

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
- retries run out, or `shouldRetry` returns `false` → `RetryError` with `attempts: { error, at }[]` and the last error as `cause`;
- `fn` throws `StopRetry` → that `StopRetry`, no more attempts;
- `signal` aborts → `AbortError`; `totalTimeout` passes → `TimeoutError`.

#### `retryable(fn, opts?)`

Returns a function with the same arguments as `fn` that runs every call through `retry`.

#### `retryOn`

Ready-made `shouldRetry` predicates:

- `retryOn.network()`: fetch `TypeError`s (`Failed to fetch`, `fetch failed`, `Load failed`, …), socket error codes (`ECONNRESET`, `ETIMEDOUT`, `UND_ERR_*`, …) and `TimeoutError`s.
- `retryOn.status(...codes)`: HTTP status on the error (`status`, `statusCode` or `response.status`); defaults to 408, 425, 429, 500, 502, 503, 504.
- `retryOn.any(...predicates)`: matches when any predicate does.

## Testing your code

Pass your own `clock` and `random` to drive time and jitter without global fake timers:

```ts
import { retry, type Clock } from 'promisepilot'

const clock: Clock = {
  now: () => now,
  setTimeout: (fn, ms) => schedule(fn, ms),
  clearTimeout: (id) => unschedule(id),
}
await retry(fn, { clock, random: () => 0.5 })
```

A ready-made manual clock (`promisepilot/testing`) is planned.

## Migrating

| From                                  | To                                   |
| ------------------------------------- | ------------------------------------ |
| `pRetry(fn, { retries })`             | `retry(fn, { retries })`             |
| `pTimeout(promise, { milliseconds })` | `withTimeout(promise, milliseconds)` |
| `delay(ms)`                           | `sleep(ms)`                          |

## License

MIT © nightlightmare
