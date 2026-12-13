# promisepilot

> Retry, rate limiting, concurrency, async debounce and timeouts with one coherent, AbortSignal-first API. Zero dependencies.

## 1. Name and uniqueness

- **npm:** `promisepilot` is available (checked 23.10.2026); `promise-pilot` and `promise_pilot` are available too, so there is no conflict under the similar-names rule.
- **PyPI:** `promisepilot` is available (see section 9 on whether a port is worth it).
- Meaning of the name: a "pilot for promises" that controls when, how many times and how many in parallel asynchronous operations run.

## 2. Publication descriptions

**npm `description`:**
`Retry with backoff, rate limiter, concurrency queue, async debounce/throttle, timeouts. AbortSignal-first, zero deps, TS.`

**GitHub About:**
`🧭 Fly your promises safely: retry, rate limit, concurrency, async debounce and timeouts — one API, built around AbortSignal.`

**Keywords:** `retry`, `backoff`, `exponential-backoff`, `rate-limit`, `throttle`, `debounce`, `concurrency`, `queue`, `p-limit`, `timeout`, `abort`, `abortsignal`, `promise`, `async`.

## 3. Full package description

### Problem

A typical project has `p-retry`, `p-limit`, `p-queue`, `p-throttle`, `lodash.debounce` and hand-written `sleep`/`withTimeout` living side by side. They follow different cancellation conventions. Some do not support `AbortSignal`, some leave `abort` listeners on the signal (a memory leak in long-lived applications). On top of that there is the classic race: `lodash.debounce` knows nothing about promises, so the response to an old search query overwrites the new one. Combining them is awkward: retries inside a limiter hold a slot while waiting for backoff.

### Solution

A set of primitives built on the same principles:

1. **Cancellation through `AbortSignal` everywhere.** Every function accepts a `signal`; any wait (backoff, queue, timeout) is interrupted immediately and listeners are removed.
2. **Composition.** Primitives wrap functions and return functions with the same signature, so they nest inside each other in any order.
3. **Predictable errors.** Typed classes `AbortError`, `TimeoutError`, `RetryError` (holds all attempts), `QueueClearedError`.
4. **Deterministic testing.** Time and randomness are injected (`clock`, `random`), so users can test their own code without mocking globals.

## 4. API

```ts
// ---------- Basics ----------
function sleep(ms: number, opts?: { signal?: AbortSignal }): Promise<void>;

function withTimeout<T>(
  task: Promise<T> | ((signal: AbortSignal) => Promise<T>),
  ms: number,
  opts?: { signal?: AbortSignal; message?: string }
): Promise<T>;
// If a function is passed, it receives a signal that is aborted on timeout, so the operation is actually cancelled.

// ---------- Retry ----------
interface RetryOptions {
  retries?: number;                    // default 3 (up to 4 attempts in total)
  minDelay?: number;                   // ms, default 200
  maxDelay?: number;                   // ms, default 30_000
  factor?: number;                     // default 2
  jitter?: 'full' | 'equal' | 'decorrelated' | 'none'; // default 'full'
  attemptTimeout?: number;             // timeout of a single attempt
  totalTimeout?: number;               // overall time budget
  shouldRetry?: (err: unknown, ctx: AttemptContext) => boolean | Promise<boolean>;
  retryAfter?: (err: unknown) => number | undefined; // ms; by default reads Retry-After from a Response/fetch errors
  onRetry?: (err: unknown, ctx: AttemptContext & { delay: number }) => void;
  signal?: AbortSignal;
}
interface AttemptContext { attempt: number; retriesLeft: number; elapsed: number }

function retry<T>(fn: (ctx: AttemptContext & { signal: AbortSignal }) => Promise<T>, opts?: RetryOptions): Promise<T>;
function retryable<A extends unknown[], T>(fn: (...args: A) => Promise<T>, opts?: RetryOptions): (...args: A) => Promise<T>;

class RetryError extends Error { attempts: { error: unknown; at: number }[] }
class StopRetry extends Error {}  // throw inside fn to stop retrying immediately

// Ready-made predicates
const retryOn: {
  network(): (err: unknown) => boolean;                 // fetch TypeError, ECONNRESET, ETIMEDOUT…
  status(...codes: number[]): (err: unknown) => boolean; // default 408, 425, 429, 500, 502, 503, 504
  any(...preds: Array<(e: unknown) => boolean>): (err: unknown) => boolean;
};

// ---------- Limiter ----------
interface LimiterOptions {
  concurrency?: number;                         // default Infinity
  rate?: { limit: number; interval: number };   // e.g. 10 requests per 1000 ms, sliding window
  autoStart?: boolean;                          // default true
  clock?: Clock;
}
interface Limiter {
  run<T>(fn: (signal: AbortSignal) => Promise<T>, opts?: { priority?: number; signal?: AbortSignal; key?: string }): Promise<T>;
  wrap<A extends unknown[], T>(fn: (...args: A) => Promise<T>, opts?: { priority?: number }): (...args: A) => Promise<T>;
  pause(): void;
  resume(): void;
  clear(reason?: unknown): void;     // rejects pending tasks with QueueClearedError
  onIdle(): Promise<void>;
  onEmpty(): Promise<void>;
  readonly size: number;             // waiting
  readonly pending: number;          // running
  setConcurrency(n: number): void;
}
function createLimiter(opts?: LimiterOptions): Limiter;

// Parallel map with a limit
function mapLimit<I, O>(items: Iterable<I> | AsyncIterable<I>, limit: number,
  fn: (item: I, index: number, signal: AbortSignal) => Promise<O>,
  opts?: { signal?: AbortSignal; stopOnError?: boolean }): Promise<O[]>;

// ---------- Debounce / throttle / latest ----------
interface DebounceOptions {
  leading?: boolean;          // default false
  trailing?: boolean;         // default true
  maxWait?: number;
  superseded?: 'share' | 'reject'; // share: all callers get the result of the last call; reject: older callers get AbortError
}
type DebouncedFn<A extends unknown[], T> = ((...args: A) => Promise<T>) & {
  cancel(): void; flush(): Promise<T | undefined>; readonly pending: boolean;
};
function debounceAsync<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>, wait: number, opts?: DebounceOptions): DebouncedFn<A, T>;

function throttleAsync<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>, interval: number,
  opts?: { leading?: boolean; trailing?: boolean }): DebouncedFn<A, T>;

// Like switchMap: a new call aborts the previous one, and only the last one makes it into the result
function latest<A extends unknown[], T>(fn: (...args: [...A, AbortSignal]) => Promise<T>):
  ((...args: A) => Promise<T>) & { cancel(): void };

// Deduplication of concurrent identical calls
function dedupe<A extends unknown[], T>(fn: (...args: A) => Promise<T>,
  opts?: { key?: (...args: A) => string; ttl?: number }): (...args: A) => Promise<T>;

// ---------- Signal utilities ----------
function anySignal(...signals: (AbortSignal | undefined)[]): { signal: AbortSignal; dispose(): void };
```

### Composition example

```ts
const limiter = createLimiter({ concurrency: 4, rate: { limit: 10, interval: 1000 } });

const fetchUser = limiter.wrap(
  retryable((id: string) => api.getUser(id), { retries: 5, shouldRetry: retryOn.status(429, 503) })
);
```

The limiter slot is held for the duration of all retries. If the slot should be freed during backoff, use the reverse order: `retryable(limiter.wrap(...))`. Both setups are described in the README.

## 5. Architecture

```
promisepilot/
├─ src/
│  ├─ core/
│  │  ├─ clock.ts          # Clock { now(), setTimeout(), clearTimeout() }, defaultClock
│  │  ├─ errors.ts         # AbortError, TimeoutError, RetryError, StopRetry, QueueClearedError
│  │  ├─ signals.ts        # anySignal (with a fallback when AbortSignal.any is missing), throwIfAborted, onAbort with dispose
│  │  └─ sleep.ts
│  ├─ timeout.ts
│  ├─ retry/
│  │  ├─ backoff.ts        # pure delay calculation functions, random is injected
│  │  ├─ predicates.ts     # retryOn.*
│  │  ├─ retry-after.ts    # header parsing: seconds and HTTP-date
│  │  └─ retry.ts
│  ├─ limiter/
│  │  ├─ heap.ts           # priority queue (binary heap, stable by insertion order)
│  │  ├─ window.ts         # sliding window for rate limit (ring buffer of timestamps)
│  │  ├─ limiter.ts
│  │  └─ map-limit.ts
│  ├─ timing/
│  │  ├─ debounce.ts
│  │  ├─ throttle.ts
│  │  ├─ latest.ts
│  │  └─ dedupe.ts
│  └─ index.ts
└─ package.json            # exports: ".", "./retry", "./limiter", "./timing"
```

**Key decisions:**

- **Listener management.** Every `abort` subscription returns a `dispose`, which is called in `finally`. This is the main difference from many alternatives, where listeners pile up on a long-lived signal.
- **`AbortSignal.any`** is used when available (Node 20.3+, modern browsers). Otherwise a custom implementation with proper cleanup is used. All supported Node versions (20+) have it, so the fallback is needed for older browsers (before Chrome 116, Safari 17.4, Firefox 124).
- **Rate limit** is implemented as a sliding window over timestamps, not a token bucket. This keeps the behavior predictable and matches how APIs describe their limits ("no more than N per interval"). A token bucket will arrive as an option in a future version.
- **Priorities** are implemented with a binary heap; FIFO order is kept for equal priority (an insertion counter as the secondary key).
- **Clock injection** allows testing without global fake timers and gives users the same tool.
- **No Node APIs:** works in the browser, Deno, Bun, Workers.
- **Size budget** (min+gzip): the whole package ≤ 6.5 kB (was 3.5 kB, raised to 4.5 kB in ADR 8 and to 6.5 kB for stage 2 in ADR 15); `retry` ≤ 1.2 kB, `createLimiter` ≤ 1.2 kB. A module budget applies to the typical import (for example, `import { retry } from 'promisepilot/retry'`); a subpath imported as a whole (with `retryOn`, `mapLimit`, error classes) has its own separate limit in `size-limit`.

## 6. Test plan

### 6.1 Unit

- **`sleep`/`withTimeout`:** resolves on time; abort before start, during and after; the timeout aborts the signal passed to the function; the task's original error is rethrown unwrapped.
- **backoff:** a table of expected delays for each jitter strategy with a fixed `random`; the `maxDelay` cap; no overflow at `attempt = 1000`.
- **retry:**
  - success on the first attempt (`onRetry` not called);
  - success on the N-th attempt;
  - exhaustion: `RetryError.attempts.length === retries + 1`;
  - `StopRetry` stops retrying immediately;
  - async `shouldRetry`;
  - `Retry-After` in seconds and in HTTP-date format takes precedence over backoff but is capped by `maxDelay`;
  - `totalTimeout` interrupts during backoff;
  - abort during an attempt and during a pause.
- **limiter:**
  - the number of concurrently running tasks never exceeds `concurrency`;
  - rate: in any window of length `interval` there are at most `limit` starts;
  - priority order, FIFO for equal priorities;
  - `pause`/`resume`; `clear` rejects waiting tasks but does not touch running ones;
  - `setConcurrency` on the fly;
  - `onIdle` and `onEmpty`;
  - aborting a queued task removes it from the queue, and no slot is lost.
- **debounce/throttle/latest/dedupe:**
  - only the last call is executed;
  - `share` and `reject` modes for superseded calls;
  - `leading` + `trailing`, `maxWait`, `flush`, `cancel`;
  - `latest` aborts the previous signal, and a stale result never resolves as the current one;
  - `dedupe` joins concurrent calls, and errors are not cached.

### 6.2 Property-based (fast-check)

- Random task schedules (durations, priorities, abort moments) are generated for the limiter. Invariants: concurrency and rate are never violated, every task settles with exactly one outcome, `size + pending` converges to 0.
- For `latest`, with random sequences of calls and response times, the final value always corresponds to the last call.

### 6.3 Leaks and reliability

- Listener leak test: wrap `AbortSignal.prototype.addEventListener` and `removeEventListener` with a counter, run 10 000 operations with one long-lived signal; the difference must be 0.
- Unhandled rejections test: a global `unhandledRejection` handler fails the test. All cancellation paths are covered.
- Memory test (Node, `--expose-gc`): after 100 000 tasks through the limiter, the heap returns to its initial level ±5 %.

### 6.4 Compatibility and CI

- Vitest on Node 22/24, a `dist` smoke test on Node 20, Bun and Deno, browsers via Vitest browser mode. The `anySignal` fallback is checked by a unit test that replaces `AbortSignal.any`.
- Types: `expectTypeOf` checks inference of argument and result types in `wrap`, `retryable`, `debounceAsync`.
- `publint`, `attw`, `size-limit`.

### 6.5 Benchmarks

Limiter throughput against `p-limit` and `p-queue` on 100 000 micro-tasks; overhead of `retry` without errors against a direct call. Goal: overhead no higher than `p-queue`'s.

## 7. README for GitHub

````markdown
# 🧭 promisepilot

[![npm](https://img.shields.io/npm/v/promisepilot)](https://www.npmjs.com/package/promisepilot)
[![bundle size](https://img.shields.io/bundlephobia/minzip/promisepilot)](https://bundlephobia.com/package/promisepilot)
[![license](https://img.shields.io/npm/l/promisepilot)](./LICENSE)

**Retry, rate limiting, concurrency, async debounce and timeouts — one coherent API built around `AbortSignal`.** Zero dependencies, ≤ 6.5 kB, runs everywhere.

```bash
npm i promisepilot
```

## Why

You probably have `p-retry`, `p-limit`, `p-throttle`, `lodash.debounce` and a hand-written `sleep` in the same project. They don't share cancellation semantics, some leak abort listeners, and none of them stop a stale search response from overwriting a fresh one. `promisepilot` replaces them with primitives that compose.

## Retry with backoff

```ts
import { retry, retryOn } from 'promisepilot';

const data = await retry(
  async ({ signal }) => {
    const res = await fetch('/api/report', { signal });
    if (!res.ok) throw res;            // throwing a Response is fine
    return res.json();
  },
  { retries: 5, shouldRetry: retryOn.any(retryOn.network(), retryOn.status()) }
);
```

Respects `Retry-After` headers out of the box. Full, equal and decorrelated jitter.

## Concurrency + rate limit

```ts
import { createLimiter } from 'promisepilot';

const limiter = createLimiter({ concurrency: 4, rate: { limit: 10, interval: 1000 } });

const results = await Promise.all(urls.map((url) =>
  limiter.run((signal) => fetch(url, { signal }).then((r) => r.json()))
));
```

Priorities, pause/resume, `onIdle()`, and cancelling a queued task frees its place immediately.

## Async debounce that understands promises

```ts
import { debounceAsync } from 'promisepilot';

const search = debounceAsync(
  (query: string, signal: AbortSignal) => fetch(`/search?q=${query}`, { signal }).then((r) => r.json()),
  300
);

input.oninput = async () => render(await search(input.value)); // stale responses never win
```

## Only the latest result

```ts
import { latest } from 'promisepilot';

const loadTab = latest((id: string, signal: AbortSignal) => api.getTab(id, { signal }));
// switching tabs quickly aborts previous requests automatically
```

## Composition

```ts
const getUser = limiter.wrap(retryable(api.getUser, { retries: 3 }));
```

| You want | Use |
|---|---|
| Hold the slot during backoff | `limiter.wrap(retryable(fn))` |
| Free the slot during backoff | `retryable(limiter.wrap(fn))` |

## Testing your code

Every primitive accepts a `clock`, so you can drive time manually without global fake timers:

```ts
import { createManualClock } from 'promisepilot/testing';
const clock = createManualClock();
const limiter = createLimiter({ rate: { limit: 1, interval: 1000 }, clock });
clock.advance(1000);
```

## API

`sleep` · `withTimeout` · `retry` · `retryable` · `retryOn` · `createLimiter` · `mapLimit` · `debounceAsync` · `throttleAsync` · `latest` · `dedupe` · `anySignal`

Full reference: [docs/api.md](https://github.com/yourname/promisepilot/blob/main/docs/api.md)

## Migrating

| From | To |
|---|---|
| `pRetry(fn, { retries })` | `retry(fn, { retries })` |
| `pLimit(4)(fn)` | `createLimiter({ concurrency: 4 }).run(fn)` |
| `new PQueue({ concurrency, intervalCap, interval })` | `createLimiter({ concurrency, rate: { limit: intervalCap, interval } })` |
| `debounce(asyncFn, 300)` | `debounceAsync(asyncFn, 300)` |

## License

MIT © Your Name
````

## 8. npm specifics

```json
{
  "name": "promisepilot",
  "description": "Retry with backoff, rate limiter, concurrency queue, async debounce/throttle, timeouts. AbortSignal-first, zero deps, TS.",
  "keywords": ["retry", "backoff", "rate-limit", "throttle", "debounce", "concurrency", "queue", "timeout", "abortsignal", "promise", "async", "p-limit", "p-retry"],
  "sideEffects": false,
  "exports": {
    ".":         { "types": "./dist/index.d.ts",   "import": "./dist/index.js",   "require": "./dist/index.cjs" },
    "./retry":   { "types": "./dist/retry.d.ts",   "import": "./dist/retry.js",   "require": "./dist/retry.cjs" },
    "./limiter": { "types": "./dist/limiter.d.ts", "import": "./dist/limiter.js", "require": "./dist/limiter.cjs" },
    "./timing":  { "types": "./dist/timing.d.ts",  "import": "./dist/timing.js",  "require": "./dist/timing.cjs" },
    "./testing": { "types": "./dist/testing.d.ts", "import": "./dist/testing.js", "require": "./dist/testing.cjs" }
  }
}
```

The `p-limit` and `p-retry` keywords help people find the package when migrating. This is acceptable practice, but the README must not present the package as either of them.

## 9. PyPI

A direct port is **not recommended** as a first step: in Python the niche is crowded (`tenacity` for retries, `aiolimiter` for rate limiting, `asyncio.Semaphore`, `anyio`), and the difference would be weak. The name `promisepilot` is available on PyPI, but the word *promise* feels unnatural to a Python audience.

If a port is needed after all, it is better to release it under a separate name focused on the one gap in the ecosystem: async debounce/throttle/latest for asyncio. A ready-made description for that case:

**PyPI summary:** `Debounce, throttle and latest-only for asyncio coroutines, with cancellation that actually cancels.`

````markdown
# promisepilot (asyncio)

Debounce, throttle and "latest-only" wrappers for asyncio coroutines. Superseded calls are cancelled, not left running.

```bash
pip install promisepilot
```

```python
from promisepilot import debounce, latest

@debounce(0.3)
async def search(query: str) -> list[str]:
    return await api.search(query)

@latest
async def load_tab(tab_id: str):
    return await api.get_tab(tab_id)   # previous call is cancelled when a new one starts
```

MIT © Your Name
````

## 10. Roadmap

### Stage 1: MVP (v0.1–v0.4)

1. **v0.1:** `sleep`, `withTimeout`, `retry`, `retryable`, `retryOn`, `anySignal`.
2. **v0.2:** `createLimiter` (concurrency, rate, priorities), `mapLimit`.
3. **v0.3:** `debounceAsync`, `throttleAsync`, `latest`, `dedupe`.
4. **v0.4:** `promisepilot/testing` (manual clock), a migration guide from p-*.

### Stage 2: going deeper

- **Circuit breaker** (`createBreaker({ failureThreshold, resetTimeout, halfOpenMax })`) with closed/open/half-open states and events. A natural complement to retry that is often written by hand.
- **Per-key limiter:** `run(fn, { key: userId })` with separate limits per key and LRU eviction of inactive keys. Needed for multi-tenant backends and "per user" limits.
- **Token bucket** as an alternative rate limit strategy (`rate: { strategy: 'bucket', capacity, refillPerSec }`) for bursty load.
- **Adaptive concurrency** (AIMD, as in TCP): the limiter lowers its parallelism by itself when 429/503 errors grow and raises it on success. A unique feature that popular alternatives lack.
- **Hedged requests:** if the first request has not answered within p95, send a duplicate, take the first response and cancel the other one.
- **Batching (DataLoader-like):** `batch(fn, { maxSize, maxWait })` collects calls within a window into one request and hands out the results.

### Stage 3: integrations

- **`promisepilot/fetch`:** `createFetch({ retry, limiter, timeout, dedupe })` returns a wrapped `fetch` with ready-made policies. This is the most common scenario and will become the main example in the README.
- **Distributed rate limit:** a `RateStore` interface (`increment(key, window)`) and separate packages `@promisepilot/redis`, `@promisepilot/upstash` for backends with multiple instances. The core stays dependency-free.
- **Observability:** `onEvent` hooks in an OpenTelemetry-compatible format (attempt, wait, start, finish), and an optional `@promisepilot/otel`.
- **React hooks** in a separate package `@promisepilot/react`: `useDebouncedAsync`, `useLatest` with automatic abort on unmount.

### Stage 4: promotion

- An article "Why your debounce returns stale results" with an interactive demo of the race.
- A comparison table with p-* and bottleneck (size, cancellation, leaks, composition) with reproducible benchmarks in the repository.
- A codemod (`npx promisepilot-migrate`) on jscodeshift to replace `p-retry` and `p-limit` automatically.

### Metrics

Weekly downloads, number of dependent packages, issues about cancellation and leak bugs (goal: zero open), bundle size does not grow above the budget.
