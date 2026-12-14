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
  concurrency?: number                          // default Infinity
       | ConcurrencyStrategy;                   // or aimd(...) (stage 2, §10)
  rate?: { limit: number; interval: number }    // e.g. 10 requests per 1000 ms, sliding window
       | RateStrategy;                          // or tokenBucket(...) (stage 2, §10)
  autoStart?: boolean;                          // default true
  clock?: Clock;
}
interface Limiter {
  run<T>(fn: (signal: AbortSignal) => Promise<T>, opts?: { priority?: number; signal?: AbortSignal }): Promise<T>;
  wrap<A extends unknown[], T>(fn: (...args: A) => Promise<T>, opts?: { priority?: number }): (...args: A) => Promise<T>;
  pause(): void;
  resume(): void;
  clear(reason?: unknown): void;     // rejects pending tasks with QueueClearedError
  onIdle(): Promise<void>;
  onEmpty(): Promise<void>;
  readonly size: number;             // waiting
  readonly pending: number;          // running
  readonly concurrency: number;      // current limit (adapts under aimd)
  setConcurrency(n: number): void;   // on an aimd limiter: back to this fixed limit for good
}
function createLimiter(opts?: LimiterOptions): Limiter;

// Token-bucket rate strategy (stage 2): a spec, every limiter gets its own bucket
function tokenBucket(opts: { capacity: number; refillPerSec: number; initial?: number /* default capacity */ }): RateStrategy;
type RateStrategy = (now: number) => (now: number) => number; // internal shape (ADR 20); build it with tokenBucket

// Adaptive concurrency (stage 2): a spec, every limiter keeps its own limit
function aimd(opts?: {
  min?: number;                            // default 1
  max?: number;                            // default 64
  initial?: number;                        // default min
  decrease?: number;                       // factor on overload; default 0.5
  isOverload?: (err: unknown) => boolean;  // default retryOn.status(429, 503)
}): ConcurrencyStrategy;
type ConcurrencyStrategy = (set: (limit: number) => void) => <T>(task: Promise<T>) => Promise<T>; // internal shape (ADR 24)

// Per-key limiter (stage 2): every key gets its own limiter with the same options
function createKeyedLimiter<Key = string>(opts?: LimiterOptions & {
  maxKeys?: number;       // default 1000; over it, idle keys are dropped LRU first
  idleTimeout?: number;   // ms; an idle key is dropped after this long; default 60_000
}): KeyedLimiter<Key>;
interface KeyedLimiter<Key> {
  run<T>(key: Key, fn: (signal: AbortSignal) => Promise<T>, opts?: { priority?: number; signal?: AbortSignal }): Promise<T>;
  get(key: Key): Limiter;            // creates on demand
  delete(key: Key): void;            // like limiter.clear() for that key, then forget it
  readonly size: number;             // number of live keys
}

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

// ---------- Circuit breaker (stage 2, promisepilot/breaker) ----------
interface BreakerOptions {
  failureThreshold?: number;              // consecutive failures to open; default 5
  resetTimeout?: number;                  // ms in open before half-open; default 30_000
  halfOpenMax?: number;                   // trial calls allowed in half-open; default 1
  isFailure?: (err: unknown) => boolean;  // default: every error except AbortError
  clock?: Clock;
}
type BreakerState = 'closed' | 'open' | 'half-open';
interface Breaker {
  run<T>(fn: (signal: AbortSignal) => Promise<T>, opts?: { signal?: AbortSignal }): Promise<T>;
  wrap<A extends unknown[], T>(fn: (...args: A) => Promise<T>): (...args: A) => Promise<T>;
  readonly state: BreakerState;
  subscribe(cb: (state: BreakerState) => void): () => void;
  reset(): void;                          // force closed, clear counters
}
function createBreaker(opts?: BreakerOptions): Breaker;
class BreakerOpenError extends Error { retryAfter: number } // ms until half-open; 0 when half-open and full

// ---------- Batching (stage 2, promisepilot/batch) ----------
interface BatchOptions<K> {
  maxSize?: number;              // distinct keys per batch; default 100
  maxWait?: number;              // ms from the first call; default 0 = next macrotask
  key?: (k: K) => unknown;       // identity for dedupe within a batch; default: the key (SameValueZero)
  clock?: Clock;
}
type BatchedFn<K, V> = ((key: K, opts?: { signal?: AbortSignal }) => Promise<V>) & { flush(): void };
function batch<K, V>(
  loadMany: (keys: K[], signal: AbortSignal) => Promise<ReadonlyArray<V | Error> | ReadonlyMap<K, V | Error>>,
  opts?: BatchOptions<K>): BatchedFn<K, V>;

// ---------- Hedged requests (stage 2, promisepilot/hedge) ----------
interface PercentileDelay {
  percentile: number;            // in [0, 100], nearest rank: 95 = p95
  window?: number;               // latest latencies kept; default 100
  initial: number;               // ms until window / 5 latencies are recorded
}
interface HedgeOptions {
  delay: number | PercentileDelay; // ms before each next hedge
  maxHedges?: number;              // extra attempts; default 1
  signal?: AbortSignal;
  clock?: Clock;
}
function hedge<T>(fn: (signal: AbortSignal) => Promise<T>, opts: HedgeOptions): Promise<T>;
function hedged<A extends unknown[], T>(fn: (...args: [...A, AbortSignal]) => Promise<T>,
  opts: Omit<HedgeOptions, 'signal'>): (...args: A) => Promise<T>; // keeps the latency window across calls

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

With a circuit breaker, `retry` goes outside: `retryable(breaker.wrap(fn))` counts every attempt and, by default, waits for `BreakerOpenError.retryAfter` (capped by `maxDelay`) instead of hammering an open breaker. The README documents both orders.

## 5. Architecture

```
promisepilot/
├─ src/
│  ├─ core/
│  │  ├─ clock.ts          # Clock { now(), setTimeout(), clearTimeout() }, defaultClock
│  │  ├─ errors.ts         # AbortError, TimeoutError, RetryError, StopRetry, QueueClearedError, BreakerOpenError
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
│  │  ├─ window.ts         # RateStrategy type; sliding window for rate limit (ring buffer of timestamps)
│  │  ├─ token-bucket.ts   # tokenBucket rate strategy (stage 2)
│  │  ├─ aimd.ts           # ConcurrencyStrategy type; aimd adaptive concurrency (stage 2)
│  │  ├─ keyed.ts          # createKeyedLimiter (stage 2)
│  │  ├─ limiter.ts
│  │  └─ map-limit.ts
│  ├─ timing/
│  │  ├─ debounce.ts
│  │  ├─ throttle.ts
│  │  ├─ latest.ts
│  │  └─ dedupe.ts
│  ├─ breaker/
│  │  └─ breaker.ts        # createBreaker (stage 2)
│  ├─ batch/
│  │  └─ batch.ts          # batch (stage 2)
│  ├─ hedge/
│  │  └─ hedge.ts          # hedge, hedged (stage 2)
│  ├─ testing/
│  │  └─ manual-clock.ts
│  └─ index.ts
└─ package.json            # exports: ".", "./retry", "./limiter", "./timing", "./breaker", "./batch", "./hedge", "./testing"
```

**Key decisions:**

- **Listener management.** Every `abort` subscription returns a `dispose`, which is called in `finally`. This is the main difference from many alternatives, where listeners pile up on a long-lived signal.
- **`AbortSignal.any`** is used when available (Node 20.3+, modern browsers). Otherwise a custom implementation with proper cleanup is used. All supported Node versions (20+) have it, so the fallback is needed for older browsers (before Chrome 116, Safari 17.4, Firefox 124).
- **Rate limit** is implemented as a sliding window over timestamps, not a token bucket. This keeps the behavior predictable and matches how APIs describe their limits ("no more than N per interval"). Since stage 2 a token bucket is available as an opt-in rate strategy (`rate: tokenBucket(...)`, §10); both implement one small internal `RateStrategy` interface, and every limiter creates its own rate state from the spec it is given. Likewise `concurrency` takes a number or a `ConcurrencyStrategy` (`aimd(...)`, §10): every limiter creates its own adaptive state, which watches each task from its start and sets the limit.
- **Priorities** are implemented with a binary heap; FIFO order is kept for equal priority (an insertion counter as the secondary key).
- **Clock injection** allows testing without global fake timers and gives users the same tool.
- **No Node APIs:** works in the browser, Deno, Bun, Workers.
- **Size budget** (min+gzip): the whole package ≤ 6.5 kB (was 3.5 kB, raised to 4.5 kB in ADR 8 and to 6.5 kB for stage 2 in ADR 15); `retry` ≤ 1.2 kB, `createLimiter` ≤ 1.25 kB (1.2 kB until ADR 25; ≤ 1.5 kB with `tokenBucket`, ≤ 1.6 kB with `aimd`), `createKeyedLimiter` ≤ 1.6 kB (with `createLimiter`), `createBreaker` ≤ 0.8 kB, `batch` ≤ 0.85 kB, `hedge` ≤ 0.7 kB, `hedged` ≤ 0.8 kB (stage-2 budgets: §10). A module budget applies to the typical import (for example, `import { retry } from 'promisepilot/retry'`); a subpath imported as a whole (with `retryOn`, `mapLimit`, error classes) has its own separate limit in `size-limit`.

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
  - aborting a queued task removes it from the queue, and no slot is lost;
  - aimd: +1 per full round of successes up to `max`; an overload error sets `max(min, floor(current · decrease))`; a burst of N concurrent overload errors decreases once (once per in-flight generation); other errors change nothing; `setConcurrency` detaches it for good; every limiter and every key keeps its own limit; a simulated backend with a hidden capacity makes the limit converge to it and oscillate between about half of it and one above it;
  - token bucket: a full bucket bursts `capacity` starts, then one start per `1000 / refillPerSec` ms at the exact moment a token is available; refill starts at limiter creation with `initial` tokens; every limiter gets its own bucket from one spec; only real starts take tokens.
- **keyed limiter:** every key gets its own limiter and rate state; idle keys are dropped after `idleTimeout` (counted from when the last task settled) and LRU first over `maxKeys`; busy keys never are (`size` may exceed `maxKeys` until they are idle); `delete` clears and forgets a key; no timer is pending, whatever the keys do.
- **hedge:** a primary that settles before `delay` starts no hedge; hedges start every `delay` ms up to `maxHedges`; the first success wins and only the attempts still running are aborted (the winner's signal never is); a failed attempt does not stop the others; once every started attempt has failed, the call rejects with the primary's error and no further hedge starts; an already aborted signal never calls `fn`; an abort rejects at once and aborts every running attempt; `hedged` uses `initial` until `window / 5` winner latencies are recorded, then the nearest-rank percentile of the latest `window`.
- **debounce/throttle/latest/dedupe:**
  - only the last call is executed;
  - `share` and `reject` modes for superseded calls;
  - `leading` + `trailing`, `maxWait`, `flush`, `cancel`;
  - `latest` aborts the previous signal, and a stale result never resolves as the current one;
  - `dedupe` joins concurrent calls, and errors are not cached.

### 6.2 Property-based (fast-check)

- Random task schedules (durations, priorities, abort moments) are generated for the limiter. Invariants: concurrency and rate are never violated, every task settles with exactly one outcome, `size + pending` converges to 0.
- Token bucket: with random capacities, (fractional) refill rates, `initial` and arrival times, any window of length `t` holds at most `capacity + refillPerSec·t` starts; after any history and any idle time, at most `capacity` tasks start at once.
- Keyed limiter: with random runs, `get`s, `delete`s and abort moments over a few keys and random `maxKeys` and `idleTimeout`, no key ever runs more than `concurrency` tasks at once and never on two limiters at once (a busy key is never dropped), every task settles once, and every key is dropped once idle long enough.
- AIMD: with random `min`, `max`, `decrease` and sequences of successes, overload errors and other errors, the limit stays in `[min, max]`, no task starts while `concurrency` tasks already run, and a burst of concurrent overload errors decreases the limit exactly once.
- Hedge: with random delays, `maxHedges` and attempt durations and outcomes, attempts start exactly at multiples of `delay` while the race is open, the earliest success wins (the primary's error when all fail), exactly the attempts still in flight are aborted, and no timer is left.
- For `latest`, with random sequences of calls and response times, the final value always corresponds to the last call.

### 6.3 Leaks and reliability

- Listener leak test: wrap `AbortSignal.prototype.addEventListener` and `removeEventListener` with a counter, run 10 000 operations with one long-lived signal; the difference must be 0.
- Unhandled rejections test: a global `unhandledRejection` handler fails the test. All cancellation paths are covered.
- Memory test (Node, `--expose-gc`): after 100 000 tasks through the limiter, the heap returns to its initial level ±5 %; the same after 100 000 tasks over 25 000 keys of a keyed limiter, all of them dropped.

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

Priorities, pause/resume, `onIdle()`, and cancelling a queued task frees its place immediately. For bursts, use a token bucket instead: `rate: tokenBucket({ capacity: 10, refillPerSec: 2 })`.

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
    "./breaker": { "types": "./dist/breaker.d.ts", "import": "./dist/breaker.js", "require": "./dist/breaker.cjs" },
    "./batch":   { "types": "./dist/batch.d.ts",   "import": "./dist/batch.js",   "require": "./dist/batch.cjs" },
    "./hedge":   { "types": "./dist/hedge.d.ts",   "import": "./dist/hedge.js",   "require": "./dist/hedge.cjs" },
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

Designed with the maintainer in issues #13–#18; the decisions below are final. **Stage 2 is complete:** all six features are implemented. Shared rules for every stage-2 feature:

- Each feature ships as its own minor release (one feature per release).
- The root entry re-exports everything; the whole-package budget is **6.5 kB** min+gzip (ADR 15). Every feature has its own budget for its typical import; `createLimiter()` stays ≤ 1.2 kB (1.25 kB since AIMD: the `concurrency` getter and the generic strategy hook, ADR 25).
- Limiter extensions are opt-in objects and factories, never new branches inside `createLimiter`, so unused code is tree-shaken.
- Each feature updates this spec, adds ADRs, glossary terms, a README section and a changeset. Same test bar as the MVP: unit tests on the manual clock, fast-check properties for invariants, listener-leak and unhandled-rejection coverage on every cancellation path, `expectTypeOf` type tests, 100% coverage, dist smoke on Node 20, Bun and Deno.

#### Circuit breaker (#13, implemented)

```ts
// promisepilot/breaker
function createBreaker(opts?: {
  failureThreshold?: number;              // consecutive failures to open; default 5
  resetTimeout?: number;                  // ms in open before half-open; default 30_000
  halfOpenMax?: number;                   // trial calls allowed in half-open; default 1
  isFailure?: (err: unknown) => boolean;  // default: every error except AbortError
  clock?: Clock;
}): Breaker;

interface Breaker {
  run<T>(fn: (signal: AbortSignal) => Promise<T>, opts?: { signal?: AbortSignal }): Promise<T>;
  wrap<A extends unknown[], T>(fn: (...args: A) => Promise<T>): (...args: A) => Promise<T>;
  readonly state: 'closed' | 'open' | 'half-open';
  subscribe(cb: (state: 'closed' | 'open' | 'half-open') => void): () => void;
  reset(): void;                          // force closed, clear counters
}

class BreakerOpenError extends Error { retryAfter: number } // ms until half-open
```

- Counts **consecutive** failures (a success resets the count); no sliding error-rate window.
- Open: calls reject immediately with `BreakerOpenError` without calling `fn`.
- Half-open: up to `halfOpenMax` trial calls run; extra calls reject with `BreakerOpenError`. All trials succeed → closed; any trial failure → open again with a fresh `resetTimeout`.
- `subscribe` instead of an EventEmitter; listeners are isolated (one throwing does not break others).
- `retry` integration: the default `retryAfter` reads `BreakerOpenError.retryAfter` (still capped by `maxDelay`), so `retry(breaker.wrap(fn))` waits for half-open instead of hammering. `retryOn.network/status` do not match `BreakerOpenError`. The README documents the composition order.
- Budget: `createBreaker()` ≤ 0.8 kB (0.7 kB in #13; raised in ADR 17). Details the issue left open are in ADR 16.

#### Batching, DataLoader-like (#14, implemented)

```ts
// promisepilot/batch
function batch<K, V>(
  loadMany: (keys: K[], signal: AbortSignal) => Promise<ReadonlyArray<V | Error> | ReadonlyMap<K, V | Error>>,
  opts?: {
    maxSize?: number;            // default 100
    maxWait?: number;            // ms; default 0 = flush on the next macrotask tick, like DataLoader
    key?: (k: K) => unknown;     // identity for dedupe within a batch; default: the key itself (SameValueZero)
    clock?: Clock;
  }
): ((key: K, opts?: { signal?: AbortSignal }) => Promise<V>) & { flush(): void };
```

- Calls within the window are collected into one `loadMany`; a full batch (`maxSize`) flushes immediately.
- Identical keys within one batch are deduped and share the result. No cache across batches (compose with `dedupe` for that).
- Results: an array aligned with `keys` (a length mismatch rejects every caller of that batch with a clear error), or a `Map` (a missing key rejects that caller). An `Error` instance in place of a value rejects only that caller (DataLoader convention).
- Abort: a caller aborted before dispatch is removed from the pending batch; after dispatch it rejects at once, and the batch's signal aborts only when every caller of that batch has aborted.
- Budget: `batch()` ≤ 0.85 kB (0.6 kB in #14; raised in ADR 19). Details the issue left open are in ADR 18: the window starts with the first call, `maxSize` counts distinct keys, an already aborted signal rejects without joining a batch, and the batch's signal aborts with the last caller's `AbortError`.

#### Token bucket rate strategy (#15, implemented)

```ts
// promisepilot/limiter
function tokenBucket(opts: { capacity: number; refillPerSec: number; initial?: number /* default capacity */ }): RateStrategy;

createLimiter({ concurrency: 4, rate: tokenBucket({ capacity: 10, refillPerSec: 2 }) });
```

- `rate: { limit, interval }` stays the sliding window (unchanged).
- `RateStrategy` is a **spec**, not shared state: each limiter that receives it creates its own bucket state (needed for the per-key limiter, where every key gets its own limiter).
- Each task start consumes one token; tokens refill continuously (fractional), never above `capacity`. Waiting tasks are scheduled for the exact moment the next token is available (no polling).
- A small internal `RateStrategy` interface that the sliding window also implements, without growing `createLimiter()` beyond 1.2 kB (if impossible, an ADR with the smallest honest limit).
- The reserved, ignored `key` option of `limiter.run` (§4) is removed (unreleased API); per-key limits come with `createKeyedLimiter`.
- Property: in any window of length `t`, starts ≤ `capacity + refillPerSec·t`; idle refill never exceeds capacity.
- Budget: `tokenBucket` adds ≤ 0.3 kB to a typical `createLimiter` import (110 B at release; `createLimiter` + `tokenBucket` ≤ 1.5 kB, ADR 21). Details the issue left open are in ADR 20: `RateStrategy` is `(now) => take` with an internal shape, refill starts at limiter creation, only real starts take tokens, and the bucket is kept in GCRA form so a waiting task's timer lands exactly on the moment its token is available.

#### Per-key limiter (#16, implemented)

```ts
// promisepilot/limiter
function createKeyedLimiter<Key = string>(opts?: LimiterOptions & {
  maxKeys?: number;       // default 1000
  idleTimeout?: number;   // ms; drop a key's limiter after it has been idle this long; default 60_000
}): KeyedLimiter<Key>;

interface KeyedLimiter<Key> {
  run<T>(key: Key, fn: (signal: AbortSignal) => Promise<T>, opts?: { priority?: number; signal?: AbortSignal }): Promise<T>;
  get(key: Key): Limiter;           // creates on demand
  delete(key: Key): void;           // like limiter.clear() for that key, then forget it
  readonly size: number;            // number of live keys
}
```

- Every key gets its own limiter with the same options (its own rate state).
- Only **idle** keys (no queued or running tasks) are evicted: LRU when `maxKeys` is exceeded, and after `idleTimeout`. A busy key is never evicted, so `size` may exceed `maxKeys` temporarily.
- No built-in global limit across keys; the README shows composing with a shared `createLimiter`.
- Budget: `createKeyedLimiter()` ≤ 1.6 kB including `createLimiter` (1 499 B at release; the whole `./limiter` subpath ≤ 2.1 kB, ADR 23). Details the issue left open are in ADR 22: idle time counts from when the key's last task settled (or `get` touched it), `get` and `run` count as use for LRU, expired keys are dropped at the next call rather than by a timer (so an idle keyed limiter keeps nothing alive), a dropped key's limiter state (paused, `setConcurrency`, rate) is forgotten, an already aborted signal does not create the key, and options are validated at creation.

#### Adaptive concurrency, AIMD (#17, implemented)

```ts
// promisepilot/limiter
function aimd(opts?: {
  min?: number;                            // default 1
  max?: number;                            // default 64
  initial?: number;                        // default min
  decrease?: number;                       // multiplicative factor on overload; default 0.5
  isOverload?: (err: unknown) => boolean;  // default retryOn.status(429, 503)
}): ConcurrencyStrategy;

createLimiter({ concurrency: aimd({ max: 32 }) });
```

- Additive increase: each successful task adds `1 / current` to the limit (≈ +1 per full round of successes), capped at `max`.
- Multiplicative decrease: an overload error sets the limit to `max(min, floor(current · decrease))`, **at most once per in-flight generation**: failures of tasks started before the last decrease do not decrease again, so a burst of concurrent 429s halves once, not to `min`.
- Non-overload errors do not change the limit.
- `Limiter` gets a readonly `concurrency` getter (current limit); `setConcurrency` on an AIMD limiter switches it back to a fixed limit.
- Like rate strategies, `aimd()` is a spec; each limiter keeps its own state.
- Tests: a simulated backend with a hidden capacity: the limit converges to and oscillates around it; a burst of N concurrent overload errors decreases once.
- Budget: `aimd` adds ≤ 0.35 kB to a typical `createLimiter` import (304 B at release; `createLimiter` + `aimd` ≤ 1.6 kB; `createLimiter()` itself ≤ 1.25 kB and the whole `./limiter` subpath ≤ 2.45 kB, ADR 25). Details the issue left open are in ADR 24: `ConcurrencyStrategy` is `(set) => watch` with an internal shape, the limit is an integer (successes are counted and +1 is added after `current` of them, with no floating-point drift), a generation is bumped by every decrease and a task can decrease only in the generation it started in, successes always count, a throwing `isOverload` counts as overload (as in the breaker), `setConcurrency` detaches AIMD for good, and options are validated in `aimd()`.

#### Hedged requests (#18, implemented)

```ts
// promisepilot/hedge
function hedge<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  opts: {
    delay: number | { percentile: number; window?: number /* default 100 */; initial: number /* ms until enough samples */ };
    maxHedges?: number;  // extra attempts; default 1
    signal?: AbortSignal;
    clock?: Clock;
  }
): Promise<T>;

function hedged<A extends unknown[], T>(fn: (...args: [...A, AbortSignal]) => Promise<T>, opts: Omit<Parameters<typeof hedge>[1], 'signal'>):
  (...args: A) => Promise<T>; // keeps the latency window across calls (needed for percentile delays)
```

- Start the primary; if it has not settled after `delay`, start a hedge (up to `maxHedges`, each after another `delay`).
- The first **success** wins; every other attempt is aborted.
- A failed attempt does not stop the others; if all fail, reject with the primary's error (what the caller would have got without hedging).
- Percentile delay: `hedged` records latencies of successful attempts in a ring buffer of `window` samples and uses the given percentile; until `window / 5` samples exist it uses `initial`.
- The README warns: only for idempotent operations.
- Budget: `hedge()` ≤ 0.7 kB (0.5 kB in #18; raised in ADR 27, 688 B at release); `hedged()` with a percentile delay ≤ 0.8 kB (794 B); the whole `./hedge` subpath ≤ 0.9 kB. Details the issue left open are in ADR 26: every attempt has its own signal and the winner's is never aborted, losers still running abort with `AbortError('Another attempt won')`, once every started attempt has failed the call rejects at once with the primary's error and later hedges never start (hedging is not retry), the percentile is nearest rank over the latest `window` winner latencies (each from its own attempt's start) and is read when each hedge timer is set, `hedge` alone keeps no history and always uses `initial`, `hedged` has the timing overloads of ADR 12, and options are validated (`hedged` throws, `hedge` rejects).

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
