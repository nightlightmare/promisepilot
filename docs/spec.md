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

// ---------- Wrapped fetch (stage 3, promisepilot/fetch; not re-exported from the root) ----------
type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
interface RequestMeta { method: string; url: URL; headers: Headers }
interface Runner { run<T>(fn: (signal: AbortSignal) => Promise<T>, opts?: { signal?: AbortSignal }): Promise<T> }
interface FetchOptions {
  fetch?: Fetch;                       // default globalThis.fetch, read at every call
  retry?: false | (Omit<RetryOptions, 'signal'> & {
    methods?: string[];                // default GET, HEAD, OPTIONS, TRACE, PUT, DELETE
    statuses?: number[];               // default 408, 425, 429, 500, 502, 503, 504
                                       // shouldRetry replaces the status/error rule, not methods
  });                                  // default { retries: 2 }
  timeout?: number;                    // ms per attempt, until the response headers
  limiter?: Runner | ((request: RequestMeta) => Runner | undefined); // taken by every attempt
  dedupe?: boolean | { key?: (request: RequestMeta) => string };    // default false; GET/HEAD only
  onEvent?: Observer;                  // source 'fetch'
  name?: string;                       // promisepilot.name of its events
  clock?: Clock;
}
function createFetch(opts?: FetchOptions): Fetch;

// ---------- Observers (stage 3, promisepilot/observe; not re-exported from the root) ----------
type PilotAttributes = Record<string, string | number | boolean>;
interface PilotEvent {
  type: 'start' | 'wait' | 'attempt' | 'finish';
  id: number;                          // operation id, unique per process
  time: number;                        // clock.now() when it happened (ended)
  error?: unknown;                     // failed attempt or finish
  attributes: PilotAttributes;         // promisepilot.* and semantic-convention names
}
type OnEvent = (event: PilotEvent) => void;
interface AttemptInfo { id: number; attempt: number; attributes: PilotAttributes }
type Observer = OnEvent | {
  onEvent: OnEvent;
  around?: <T>(info: AttemptInfo, fn: () => T) => T;  // runs every attempt; its exception fails it
};
interface ObserveOptions { name?: string; clock?: Clock }
function observeRetry(observer: Observer, opts?: ObserveOptions): typeof retry;
function observeHedge(observer: Observer, opts?: ObserveOptions): typeof hedge;
function observeLimiter(limiter: Limiter, observer: Observer, opts?: ObserveOptions): Limiter;
function observeKeyedLimiter<Key>(limiter: KeyedLimiter<Key>, observer: Observer,
  opts?: ObserveOptions & { keyAttribute?: (key: Key) => string | undefined }): KeyedLimiter<Key>;
function observeBreaker(breaker: Breaker, observer: Observer, opts?: ObserveOptions): Breaker;
function observeMemoized<A extends unknown[], T>(memoized: MemoizedFn<A, T>, observer: Observer,
  opts?: ObserveOptions): MemoizedFn<A, T>;  // stage 4; source 'cache'

// ---------- Cache (stage 4, promisepilot/cache; not re-exported from the root) ----------
interface MemoizeOptions<A extends unknown[]> {
  key?: (...args: A) => unknown;       // Map key (SameValueZero); default JSON.stringify(args)
  ttl?: number;                        // ms a result is fresh after it settled; default Infinity
  staleWhileRevalidate?: number;       // ms after ttl a stale result is served while refreshing; default 0
  maxKeys?: number;                    // default 1000; over it, settled entries are dropped LRU first
  clock?: Clock;                       // only now() is used: no timers
}
type CacheStatus = 'fresh' | 'stale' | 'pending';
type MemoizedFn<A extends unknown[], T> = ((...args: [...A, signal?: AbortSignal]) => Promise<T>) & {
  delete(...args: A): void;            // forget the key; waiters still get a call in flight
  clear(): void;                       // delete every key
  status(...args: A): CacheStatus | undefined; // no LRU touch, no call
  readonly size: number;               // live entries (fresh, stale, in flight)
};
function memoizeAsync<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>, opts?: MemoizeOptions<A>): MemoizedFn<A, T>;
// plus ADR 12's overloads for fn without parameters and fn without a signal parameter

// ---------- Distributed rate limit (stage 3, promisepilot/distributed; not re-exported from the root) ----------
interface RateRule { limit: number; interval: number }  // sliding window, as rate: { limit, interval }
interface RateStore {
  // Atomically: record a start and resolve 0, or record nothing and resolve the ms to wait.
  take(key: string, rule: RateRule): Promise<number>;
}
function createDistributedLimiter(opts: RateRule & {
  store: RateStore;
  prefix?: string;                     // default 'promisepilot:'
  failOpen?: boolean;                  // run tasks when the store fails; default false
  clock?: Clock;
}): DistributedLimiter;
interface DistributedLimiter {
  run<T>(key: string, fn: (signal: AbortSignal) => Promise<T>, opts?: { signal?: AbortSignal }): Promise<T>;
  get(key: string): Runner;
}
function memoryRateStore(opts?: { clock?: Clock }): RateStore;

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

Since stage 3 the repository is a pnpm workspace (ADR 28). The core is `packages/promisepilot`;
repository-wide docs and tooling stay at the root:

```
/                          # private workspace root: dev tooling, docs, CI, changesets
├─ docs/                   # spec.md, adr/, design/
├─ GLOSSARY.md, README.md  # README.md is the core's README, copied into the package at pack time
├─ context7.json           # Context7 configuration: indexed docs and rules (ADR 46)
├─ llms.txt, llms-full.txt # generated from the READMEs by scripts/llms.mjs, not in any package (ADR 46)
├─ tsconfig.base.json      # extended by every package's tsconfig.json
├─ vitest.config.ts        # test.projects: ['packages/*']; coverage config lives in each package
├─ scripts/
│  ├─ coverage-badge.mjs   # README badge from the core's coverage/coverage-summary.json
│  ├─ llms.mjs             # writes llms.txt and llms-full.txt; --check in CI (ADR 46)
│  ├─ markdown.mjs         # headings and GitHub anchors, shared by llms.mjs and the docs site
│  └─ release.mjs          # publishes every unpublished package (ADR 29)
├─ site/                   # the docs site, not a workspace package (ADR 44, 45; site/README.md)
└─ packages/
   ├─ promisepilot/        # the core (below)
   ├─ redis/               # @promisepilot/redis: redisStore (stage 3)
   ├─ otel/                # @promisepilot/otel: otelObserver (stage 3)
   ├─ react/               # @promisepilot/react: useDebouncedAsync, useLatestAsync (stage 3)
   └─ migrate/             # @promisepilot/migrate: codemod (stage 4)
```

The core package:

```
packages/promisepilot/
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
│  ├─ observe/
│  │  ├─ emit.ts           # operation ids, event construction, outcome classification (stage 3)
│  │  └─ observers.ts      # observeRetry, observeHedge, observeLimiter, observeKeyedLimiter, observeBreaker,
│  │                       # observeMemoized (stage 4)
│  ├─ cache/
│  │  └─ memoize.ts        # memoizeAsync (stage 4)
│  ├─ fetch/
│  │  └─ fetch.ts          # createFetch (stage 3)
│  ├─ distributed/
│  │  ├─ distributed.ts    # createDistributedLimiter (stage 3)
│  │  └─ memory-store.ts   # memoryRateStore
│  ├─ testing/
│  │  └─ manual-clock.ts
│  └─ index.ts
├─ test/, bench/, scripts/smoke.mjs, tsdown.config.ts, vitest.config.ts, tsconfig.json, CHANGELOG.md
└─ package.json            # exports: ".", "./retry", "./limiter", "./timing", "./breaker", "./batch", "./hedge",
                           #          "./observe", "./fetch", "./distributed", "./cache", "./testing"
```

**Key decisions:**

- **Listener management.** Every `abort` subscription returns a `dispose`, which is called in `finally`. This is the main difference from many alternatives, where listeners pile up on a long-lived signal.
- **`AbortSignal.any`** is used when available (Node 20.3+, modern browsers). Otherwise a custom implementation with proper cleanup is used. All supported Node versions (20+) have it, so the fallback is needed for older browsers (before Chrome 116, Safari 17.4, Firefox 124).
- **Rate limit** is implemented as a sliding window over timestamps, not a token bucket. This keeps the behavior predictable and matches how APIs describe their limits ("no more than N per interval"). Since stage 2 a token bucket is available as an opt-in rate strategy (`rate: tokenBucket(...)`, §10); both implement one small internal `RateStrategy` interface, and every limiter creates its own rate state from the spec it is given. Likewise `concurrency` takes a number or a `ConcurrencyStrategy` (`aimd(...)`, §10): every limiter creates its own adaptive state, which watches each task from its start and sets the limit.
- **Priorities** are implemented with a binary heap; FIFO order is kept for equal priority (an insertion counter as the secondary key).
- **Clock injection** allows testing without global fake timers and gives users the same tool.
- **No Node APIs:** works in the browser, Deno, Bun, Workers. (`@promisepilot/migrate` is a Node
  command-line tool, not a library, and is the one exception; ADR 41.)
- **Size budget** (min+gzip): the whole package ≤ 6.5 kB (was 3.5 kB, raised to 4.5 kB in ADR 8 and to 6.5 kB for stage 2 in ADR 15); `retry` ≤ 1.2 kB, `createLimiter` ≤ 1.25 kB (1.2 kB until ADR 25; ≤ 1.5 kB with `tokenBucket`, ≤ 1.6 kB with `aimd`), `createKeyedLimiter` ≤ 1.6 kB (with `createLimiter`), `createBreaker` ≤ 0.8 kB, `batch` ≤ 0.85 kB, `hedge` ≤ 0.7 kB, `hedged` ≤ 0.8 kB (stage-2 budgets: §10). The stage-3 subpaths `./observe`, `./fetch` and `./distributed` and the stage-4 subpath `./cache` are not re-exported from the root and have their own budgets (§10, ADR 30, ADR 40, ADR 43); scoped packages have theirs, measured with their peers external except the core code they import. A module budget applies to the typical import (for example, `import { retry } from 'promisepilot/retry'`); a subpath imported as a whole (with `retryOn`, `mapLimit`, error classes) has its own separate limit in `size-limit`.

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
- **observers (stage 3):** every `start` has exactly one `finish`; attempts and waits are reported at their end with measured durations, 0 ms waits never; outcomes classify `AbortError`, `TimeoutError`, `BreakerOpenError`, `QueueClearedError`; a throwing `onEvent` changes nothing; `around` wraps every attempt and its exception fails that attempt; observed instances delegate every other member.
- **createFetch (stage 3):** default retries only idempotent methods on retryable statuses and network errors; `Retry-After` is honoured; retried response bodies are cancelled; exhausted statuses resolve with the last response, exhausted errors reject with `RetryError`; a `ReadableStream` body is sent once; a `Request` input is cloned per attempt; `timeout` is per attempt and stops at the headers; the caller's signal still aborts a resolved body; every attempt goes through the limiter; dedupe joins only `GET`/`HEAD` with equal method, URL and headers, hands each caller a clone and aborts the shared call only when all callers aborted.
- **distributed limiter (stage 3):** one `take` in flight per key per process; FIFO per key; an aborted waiter leaves at once and a start recorded for an aborted head goes to the next waiter; store errors reject (or run with `failOpen`); no timer while nobody waits. `memoryRateStore` and `redisStore` pass one shared `RateStore` contract suite.
- **memoizeAsync (stage 4):** fresh values resolve without a call; stale values resolve at once and start one background refresh; expired and missing keys call `fn`; concurrent calls of a key share one call; an aborted caller rejects at once and the shared call goes on while others wait, and is aborted (with the last caller's `AbortError`) when nobody waits; an already aborted signal never calls or joins; errors are never cached and a failed refresh keeps the stale value; `maxKeys` drops settled entries LRU first and never one in flight; `delete`/`clear` forget keys, let waiters finish and abort unwaited refreshes; `status` and `size` touch nothing; options are validated; no timer is ever pending.
- **@promisepilot/migrate (stage 4):** fixture pairs for every mapping of ADR 41 and `docs/design/stage-4.md` Q44–Q49 (ESM and CJS, `.js`/`.ts`/`.tsx`, aliases, shadowing, partial conversion); every output is a fixed point; outputs without a TODO type-check against the core; behaviour tests compare the p-* input with the promisepilot output on the trickiest mappings; the CLI's flags, git guard, summary and exit codes.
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
- Observers (stage 3): with random operations (outcomes, waits, aborts), every `start` has exactly one `finish`, ids are unique, attempts are numbered 1..n, the events of one operation are in time order, and the observed result equals the unobserved one. Since stage 4 the operations include `observeMemoized` calls over shared keys: each `start` carries a cache result, there are no attempts, and a `hit` or `stale` finishes in 0 ms.
- `createFetch` (stage 3): with random sequences of statuses, network errors and timeouts, attempts ≤ `retries + 1`, a method outside `retry.methods` is attempted once, every retried response body is cancelled, and the call settles exactly once as specified.
- Distributed limiter (stage 3): with N simulated processes sharing one `memoryRateStore` and random arrivals and aborts, no window of `interval` ms holds more than `limit` starts, every task settles once, and no timer is left.
- `memoizeAsync` (stage 4), against a reference model: with random calls over a few keys, outcomes, durations, caller aborts, `delete`, `clear` and clock advances, at most one call of `fn` is in flight per key; a caller gets a value `fn` produced for its key that settled at most `ttl + staleWhileRevalidate` ms earlier, or an error from a call it waited on; every caller settles once; a shared signal aborts exactly when its last waiter left or its unwaited key was deleted; settled entries never exceed `maxKeys` after a call; no timer is pending.

### 6.3 Leaks and reliability

- Listener leak test: wrap `AbortSignal.prototype.addEventListener` and `removeEventListener` with a counter, run 10 000 operations with one long-lived signal; the difference must be 0.
- Unhandled rejections test: a global `unhandledRejection` handler fails the test. All cancellation paths are covered.
- Memory test (Node, `--expose-gc`): after 100 000 tasks through the limiter, the heap returns to its initial level ±5 %; the same after 100 000 tasks over 25 000 keys of a keyed limiter, all of them dropped; the same for the distributed limiter's per-key queues and `@promisepilot/otel`'s open-span map (stage 3).
- The listener-leak and unhandled-rejection tests also cover `createFetch` (with native `AbortSignal.any`), the distributed limiter and every observer (stage 3, `observeMemoized` since stage 4), and `memoizeAsync` with failed and cancelled refreshes and cancelled shared calls (stage 4); the memory test also runs 100 000 distinct keys through `memoizeAsync` with `maxKeys: 1000`.

### 6.4 Compatibility and CI

- Since stage 3 (workspace): lint, format and typecheck once at the root; tests, coverage, build, `size-limit` and publish checks per package; Redis integration tests against Redis 7, Valkey 8 and an Upstash REST emulator (`hiett/serverless-redis-http`) as service containers; React tests on React 18 and 19; `@promisepilot/otel` against `@opentelemetry/sdk-trace-base` with an in-memory exporter.
- Vitest on Node 22/24, a `dist` smoke test on Node 20, Bun and Deno, browsers via Vitest browser mode. The `anySignal` fallback is checked by a unit test that replaces `AbortSignal.any`.
- Types: `expectTypeOf` checks inference of argument and result types in `wrap`, `retryable`, `debounceAsync`.
- `publint`, `attw`, `size-limit`.

### 6.5 Benchmarks

Limiter throughput against `p-limit`, `p-queue` and `bottleneck` (stage 4) on 100 000 micro-tasks; overhead of `retry` without errors against a direct call. Goal: overhead no higher than `p-queue`'s. Throughput is machine-dependent: it is run by hand and recorded in `docs/benchmarks.md`.

Comparison (stage 4, ADR 42): `pnpm --filter promisepilot compare` measures, for promisepilot and `p-retry`, `p-limit`, `p-queue`, `p-throttle`, `p-debounce`, `p-memoize` and `bottleneck`, the min+gzip size of the typical import, `AbortSignal` support, whether an abort during a wait rejects at once and frees the place, abort listeners left after 10 000 operations on one signal, and whether one abort crosses a retry-around-limiter composition. `--write` regenerates the tables in `README.md` and `docs/benchmarks.md`; CI runs `--check`.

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
    "./observe": { "types": "./dist/observe.d.ts", "import": "./dist/observe.js", "require": "./dist/observe.cjs" },
    "./fetch":   { "types": "./dist/fetch.d.ts",   "import": "./dist/fetch.js",   "require": "./dist/fetch.cjs" },
    "./distributed": { "types": "./dist/distributed.d.ts", "import": "./dist/distributed.js", "require": "./dist/distributed.cjs" },
    "./cache":   { "types": "./dist/cache.d.ts",   "import": "./dist/cache.js",   "require": "./dist/cache.cjs" },
    "./testing": { "types": "./dist/testing.d.ts", "import": "./dist/testing.js", "require": "./dist/testing.cjs" }
  }
}
```

The real `exports` keep the nested `import`/`require` layout with separate `.d.ts`/`.d.cts` (ADR 4).

**Scoped packages (stage 3)** live in the same workspace and are released independently (ADR 29):

| Package | Exports | Peers |
|---|---|---|
| `@promisepilot/redis` | `redisStore` | `promisepilot >=0.2.0 <1` |
| `@promisepilot/otel` | `otelObserver` | `promisepilot`, `@opentelemetry/api ^1.9.0` |
| `@promisepilot/react` | `useDebouncedAsync`, `useLatestAsync` | `promisepilot`, `react >=18` |
| `@promisepilot/migrate` (stage 4) | bin `promisepilot-migrate`, `./transform` | none; runtime dependency `jscodeshift ^17.4.1` |

Each has `publishConfig: { access: "public", provenance: true }`, `sideEffects: false`, ESM + CJS with types, `engines.node >= 20`, its own README and CHANGELOG, and no runtime
`dependencies`. The exception is `@promisepilot/migrate`, a command-line tool that no app imports:
it depends on `jscodeshift`, ships its transform as CommonJS, and runs on Node only (ADR 41). The npm organization `promisepilot` is created by the maintainer, who also does the
first publish of each scoped package and adds its trusted publisher (ADR 29).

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

Designed in a grilling pass (`docs/design/stage-3.md`, Q1–Q74; ADRs 28–35); the decisions below are
final. Implementation slices are drafted in `.scratch/stage-3/`. Shared rules for every stage-3
feature:

- **Workspace.** The repository is a pnpm workspace; the core lives in `packages/promisepilot`,
  scoped packages in `packages/<name>` (ADR 28). Packages are versioned independently; scoped
  packages peer-depend on `promisepilot >=0.N.0 <1` and never bundle it (ADR 29).
- **Releases.** `release.yml` runs `scripts/release.mjs`: for every public package in dependency
  order, `pnpm pack` + `npm publish <tgz>` (OIDC, provenance) when its version is not on npm, and a
  `<name>@<version>` tag and GitHub release when missing (ADR 29; a core version released as
  `v<version>` before the workspace counts as released). `--dry-run` prints the plan; CI runs it. `Needs: maintainer`: the npm
  organization `promisepilot`, and for each scoped package the first publish by hand and its
  trusted publisher.
- **Core budget.** Existing primitives get no new options; every stage-2 budget stays. The new core
  subpaths `./observe`, `./fetch` and `./distributed` are not re-exported from the root, which
  keeps its 6.5 kB budget (ADR 30).
- **One feature per release**, as in stage 2: each core feature is a core minor release; each
  scoped package starts at `0.1.0`.
- **Same test bar as stage 2**: unit tests on the manual clock, fast-check properties, listener-leak
  and unhandled-rejection coverage on every cancellation path, `expectTypeOf` type tests, 100%
  coverage (per package for scoped packages), dist smoke on Node 20, Bun and Deno where the package
  runs there. Each feature updates this spec, adds ADRs where it decides open details, glossary
  terms, README sections and a changeset.

#### Observers (`promisepilot/observe`, implemented)

API in §4. Events come from opt-in observers that wrap a primitive or an instance and return a
drop-in replacement; primitives get no `onEvent` option (ADR 31).

- Every call is an **operation** with a process-unique `id`: `start` when called, then `wait` and
  `attempt` events, then exactly one `finish`. `wait`, `attempt` and `finish` are emitted when what
  they describe ends, with its measured duration. Waits of 0 ms and waits cut by an abort are not
  reported.
- Attributes are flat strings, numbers and booleans: `promisepilot.source` (`retry`, `hedge`,
  `limiter`, `keyed_limiter`, `breaker`, `fetch`, `cache` since stage 4), `promisepilot.name`, `promisepilot.attempt`,
  `promisepilot.attempts`, `promisepilot.duration_ms`, `promisepilot.outcome`,
  `promisepilot.wait.kind` (`queue`, `backoff`), `promisepilot.breaker.state`, `promisepilot.cache.result` (stage 4), `promisepilot.key`
  (only with `keyAttribute`), `error.type` (the error's `name`, or a thrown response's status), and
  for fetch `http.request.method`, `server.address`, `server.port`, `http.response.status_code`.
- Outcomes: `success`, `error`, `aborted` (`AbortError`), `timeout` (`TimeoutError`), `rejected`
  (`BreakerOpenError`, `QueueClearedError`), classified by `name`.
- Retry: an attempt per call of `fn`; a `backoff` wait from `onRetry` to the next attempt (the
  user's `onRetry` still runs). Hedge: an attempt per call of `fn`, the primary is 1, losers end
  `aborted`. Limiter: a `queue` wait from `run` to the call of `fn`, one attempt. Keyed limiter:
  the same per key; `get(key)` returns an observed limiter. Breaker: `start` carries the state; a
  refused call finishes `rejected` with no attempt.
- `around(info, fn)` wraps every attempt (for tracing contexts); its exceptions fail the attempt.
  Exceptions from `onEvent` are ignored. Observers add no listeners and no timers, and never change
  a result.
- Budgets: `observeLimiter` ≤ 0.9 kB (851 B at release); `observeRetry` ≤ 1.9 kB with `retry`
  (1.86 kB); whole subpath ≤ 2.65 kB (2.62 kB). The design estimates (0.45, 1.6 and 2.3 kB) did
  not fit the event model; ADR 36 records the measured limits and the details settled in
  implementation: an attempt still running when its operation settles (a hedge loser, a retry
  attempt past `attemptTimeout`, an aborted running limiter task) ends then, with its aborted
  signal's reason or the operation's error, so `finish` is always last; `error.type` falls back to
  `_OTHER`; observed instances are `Proxy`-based drop-ins that bind delegated methods.

#### Wrapped fetch (`promisepilot/fetch`, implemented)

API in §4. `createFetch(opts)` returns a function with `fetch`'s signature and becomes the README's
main example (ADR 32).

- Policy order: dedupe → retry → limiter → timeout → fetch. Every attempt takes a limiter slot and
  counts against the rate; no slot is held during backoff.
- `input` and `init` pass through unchanged except `signal` (platform options survive); a `Request`
  input is cloned per attempt; the underlying `fetch` is `opts.fetch` or `globalThis.fetch` read at
  every call.
- Retry is on by default (`retries: 2`); `retry: false` disables it. Retried: methods in
  `retry.methods` (default `GET`, `HEAD`, `OPTIONS`, `TRACE`, `PUT`, `DELETE`) on a status in
  `retry.statuses` (default 408, 425, 429, 500, 502, 503, 504) or a `retryOn.network()` error.
  `Retry-After` is honoured. A user `shouldRetry` replaces the predicate and sees the response or
  error. An `init.body` that is a `ReadableStream` makes the call a single attempt.
- Settling: a response that is not retried resolves, whatever its status; exhausted retries on a
  status resolve with the last response; exhausted retries on an error reject with `RetryError`;
  other errors reject as they are; aborts with `AbortError`; `retry.totalTimeout` with
  `TimeoutError`. Retried responses have their body cancelled.
- `timeout`: per attempt, until the headers (`TimeoutError`, retried); the body is not covered.
- Signals: `init.signal` aborts waits and attempts and still aborts the body after the call
  resolved; nothing of ours aborts a resolved response. Under the `anySignal` fallback the combined
  signal keeps one listener on the caller's signal until it aborts or is collected (the only
  deliberate exception to the no-leftover-listener rule).
- `limiter`: a `Runner` or a function of `{ method, url, headers }` returning one (per host, per
  key) or `undefined`.
- `dedupe` (off by default): joins concurrent `GET`/`HEAD` calls without a body whose method, URL
  and sorted headers are equal (or whose `key` is equal); every caller gets a `response.clone()`;
  a caller's abort rejects that caller only; the shared call aborts when all its callers aborted;
  nothing is cached after settling.
- `onEvent`: `source: 'fetch'` events with HTTP attributes; the full URL is never emitted.
- Budget: `createFetch` ≤ 3.15 kB including `retry` and the event model (3.12 kB at release); whole
  subpath ≤ 3.2 kB (3.16 kB). The design estimate (2.3 kB) did not count the event model; ADR 37
  records the measured limits and the details settled in implementation: a user `shouldRetry`
  replaces the status and error rule but not the method rule; a call that is not retried rejects
  with its attempt's own error (`RetryError` only when retries ran out); the caller's signal is
  `init.signal`, else a `Request` input's; with dedupe the last caller gets the response itself
  and the others clones, a joined caller's signal does not abort its body after the call resolved,
  and joined callers add no events.

#### Distributed rate limit (`promisepilot/distributed`, `@promisepilot/redis`)

API in §4 (ADR 33, ADR 34). **`promisepilot/distributed` and `@promisepilot/redis` are
implemented.**

- `RateStore.take(key, { limit, interval })` atomically records a start and resolves `0`, or
  records nothing and resolves the ms to wait. The limit is the sliding window of the local
  `{ limit, interval }`: across all processes sharing a store and key, at most `limit` starts in
  any `interval` ms, on the store's clock.
- `createDistributedLimiter` limits the rate only (compose a local `createLimiter` for
  concurrency). Per key, callers queue FIFO and only the head calls `take`; a wait is one timer for
  the returned ms; no timer while nobody waits; an aborted waiter leaves at once; a start recorded
  for an aborted head goes to the next waiter. Store errors reject the caller unless `failOpen`.
  Options are validated at creation (`limit` integer ≥ 1, `interval` finite > 0; `RangeError`).
  Once `fn` is called, an abort is left to `fn` and its signal (the run settles with `fn`'s
  result); each waiting caller has its own `abort` listener, removed when it leaves the queue.
- `memoryRateStore({ clock })` is the in-memory reference implementation. Keys whose last start
  expired are dropped by a sweep on `take`, at most once per `interval` (no timer). The shared
  contract suite is `rateStoreContract` in `packages/promisepilot/test/helpers`.
- `@promisepilot/redis`: `redisStore(client)` for ioredis/iovalkey, node-redis v4/v5 and
  `@upstash/redis` (detected by shape; no runtime dependencies). One sorted set per key, a Lua
  sliding-window log on server `TIME`, `EVALSHA` with a precomputed SHA-1 and `EVAL` on
  `NOSCRIPT`. Redis ≥ 7, Valkey ≥ 7.2, Upstash. No `@promisepilot/upstash` package. ioredis is
  called with positional `evalsha`/`eval` (no `defineCommand` on the user's client); times are in
  µs, members are `<µs>:<count>`; the wait is for the start `limit` places from the newest. Peer
  `promisepilot >=0.2.0 <1`. Integration tests (`test:integration`) run with `REDIS_URL`,
  `VALKEY_URL`, `SRH_URL`/`SRH_TOKEN` and, optionally, `UPSTASH_REDIS_REST_URL`/`_TOKEN`.
- Budgets: `createDistributedLimiter` ≤ 0.7 kB; `memoryRateStore` ≤ 0.35 kB; `./distributed`
  whole ≤ 0.9 kB; `redisStore` ≤ 0.8 kB. Measured: 0.69 kB, 0.24 kB, 0.87 kB and 0.52 kB.

#### OpenTelemetry (`@promisepilot/otel`)

- `otelObserver({ tracer?, tracerName? })` returns an `Observer`. One `INTERNAL` span per
  operation, named `promisepilot.name` or `promisepilot.<source>`, parented on the active context
  at `start`; one child span per attempt, started in `around` (the attempt runs in its context, so
  HTTP client spans nest) and ended by the `attempt` event; `wait` events become span events at the
  wait's start time. `error`, `timeout` and `rejected` set status `ERROR` and record the exception;
  `aborted` leaves it unset. Times come from the events, except an attempt span's start:
  `AttemptInfo` has no time, so it starts at `Date.now()` (the observers' default clock). The
  attempt span is named `<operation span name> attempt`. A thrown value that is not an `Error`
  (no `name` or `message`) is recorded as `{ name: error.type, message: String(value) }`.
- Open spans are kept by `id` and dropped at `finish`; attempt spans by `id` and attempt number,
  dropped at their `attempt` event. No metrics in stage 3.
- Peers `@opentelemetry/api ^1.9.0`, `promisepilot >=0.2.0 <1`. Budget ≤ 0.6 kB with the API and
  the core external. Measured: 0.57 kB.

#### React hooks (`@promisepilot/react`)

- `useDebouncedAsync(fn, wait, { leading, trailing, maxWait, clock })` and `useLatestAsync(fn)` (not
  `useLatest`, which names a common ref hook) return `{ status, data, error, run, cancel }` (plus
  `flush` for the debounced one). `run` returns nothing (ADR 35).
- `run` sets `pending` at once; success sets `data` and clears `error`; failure sets `error` and
  keeps `data`; superseded, cancelled and unmounted invocations never update state and an
  `AbortError` is never stored (one from the latest invocation acts as a cancel); `cancel()`
  returns to the last settled status.
- `run`/`cancel`/`flush` are stable; `fn` is read from a ref; changing `wait` or an option recreates
  the inner function; unmount cancels; StrictMode remounts work. `'use client'`; nothing runs during
  render.
- Peers `react >=18`, `promisepilot`. Budgets with `react` external: `useDebouncedAsync` ≤ 1.3 kB
  including `debounceAsync` (1.11 kB), `useLatestAsync` ≤ 1.0 kB (0.84 kB), whole ≤ 1.5 kB
  (1.2 kB). ADR 38 records the details settled in implementation: the inner function is created
  by the first `run`, only the latest `run` touches state, and how the budgets and React 18 tests
  are run.

### Stage 4: cache, codemod, comparison

Designed in a grilling pass (`docs/design/stage-4.md`, Q1–Q71; ADRs 39–42); the decisions below
are final. Implementation slices are drafted in `.scratch/stage-4/`. The release is core `0.3.0`
(the cache feature) and `@promisepilot/migrate` `0.1.0`; the comparison changes only unpublished
files. Shared rules: those of stage 3 (one feature per release, the same test bar, 100 % coverage
per package, spec/ADR/glossary/README/changeset updates). Not in this stage: the article "Why your
debounce returns stale results" and its demo (outside the workspace), and codemod transforms for
`p-queue`, `p-map`, `p-timeout` and `delay`.

#### Cache (`promisepilot/cache`, implemented)

API in §4 (ADR 39, ADR 40; details settled in implementation and the measured budgets: ADR 43).
Not re-exported from the root.

- `memoizeAsync(fn, opts)`: `fn` gets a shared signal as its last argument (ADR 12's overloads);
  the memoized function takes `fn`'s arguments and an optional trailing caller signal, recognised
  by `instanceof AbortSignal` and never part of the key. `key(...args)` returns any `Map` key;
  default `JSON.stringify(args)`; a key that cannot be computed rejects the call.
- A successful result is **fresh** for `ttl` ms after its call settled (default `Infinity`),
  **stale** for the next `staleWhileRevalidate` ms (default `0`), then **expired**. Fresh:
  resolve without a call. Stale: resolve at once with the stale value and start one background
  refresh unless a call is in flight. In flight: join. Missing or expired: call `fn`.
- At most one call per key is in flight; its callers are **waiters**. An aborted waiter rejects
  at once with `AbortError` (listener removed); the call is aborted, with that last waiter's
  `AbortError`, and its entry dropped only when no waiter is left. Callers without a signal and
  background refreshes never leave. An already aborted signal rejects before anything else.
- Errors are never cached: every waiter rejects, the key is released. A failed background
  refresh is swallowed and the stale value stays until its own expiry.
- `maxKeys` (default 1000): when a call settles, settled entries over it are dropped LRU first;
  entries in flight never are, so `size` may exceed it, but settled entries never do (ADR 43).
  Calls, and the end of a key's call, count as use; `status`, `delete` and `size` do not.
- No timers: expiry is checked on use, plus a sweep at most once per `ttl +
  staleWhileRevalidate` ms; only `clock.now()` is used.
- `delete(...args)` and `clear()` forget keys: waiters still get a call in flight, its result is
  not stored, and an in-flight call nobody waits for is aborted. `status(...args)` is `'fresh'`,
  `'stale'`, `'pending'` or `undefined`. `size` counts live entries.
- Options are validated at creation (`ttl`, `staleWhileRevalidate` ≥ 0 or `Infinity`; `maxKeys`
  an integer ≥ 1 or `Infinity`; `RangeError`). `this` is not forwarded; a recursive call with the
  same key never settles. `dedupe` is unchanged. The README warns that a module-level memoized
  function on a server is shared by every request.
- `observeMemoized(memoized, observer, opts?)` in `promisepilot/observe` (implemented): a
  drop-in (a `Proxy` with an `apply` trap; every member is the original's, so `size` stays live);
  each call is an operation with source `cache` whose `start` carries `promisepilot.cache.result`
  (`hit`, `stale`, `join`, `miss`, from `status` before the call, without the caller signal), then
  one `finish`; background refreshes are not reported. A key that cannot be computed is a `miss`
  and the call rejects as unobserved (ADR 40).
- Budgets: `memoizeAsync()` ≤ 0.95 kB (measured 0.95 kB; 0.9 kB in ADR 40), `./cache` whole
  ≤ 1.0 kB (0.98 kB; was 0.95 kB), raised in ADR 43 after compaction; `observeMemoized()`
  ≤ 0.85 kB (measured 0.84 kB), `./observe` whole ≤ 2.85 kB (2.76 kB; was 2.65 kB); the root
  budget is unchanged.
- Compared with `p-memoize` 9: the same "rejections never cached" and concurrent sharing; a
  different default key; `clear` and `delete` as methods; no pluggable or async storage,
  `shouldCache` or decorator in `0.3.0` (addable later); added TTL, stale-while-revalidate,
  signals and a bound.

#### Codemod (`@promisepilot/migrate`)

ADR 41. `npx @promisepilot/migrate [paths…]` (bin `promisepilot-migrate`, `packages/migrate`)
rewrites `p-retry`, `p-limit`, `p-throttle` and `p-debounce` usage. **The package (CLI, shared
transform machinery) and the `p-retry`, `p-limit`, `p-throttle` and `p-debounce` passes are
implemented**.

- **Exact or TODO**: a construct is rewritten only when the result behaves the same; otherwise it
  stays with `// TODO(promisepilot-migrate): <reason and fix>` on its statement. A limiter or
  throttle binding converts completely or not at all. Differing defaults are written out
  (`retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none'`). Differences that apply to
  every call are printed once in the summary. Idempotent.
- **Mappings** (full tables in `docs/design/stage-4.md` Q46–Q49): `pRetry`/`makeRetriable` →
  `retry`/`retryable` with renamed options (`minTimeout` → `minDelay`, `maxTimeout` →
  `maxDelay`, `randomize` → `jitter` (`true` + TODO: the spread differs), `maxRetryTime` →
  `totalTimeout` + TODO), the attempt number as `{ attempt }` (a non-inline input `f` as
  `({ attempt }) => f(attempt)`, + TODO when `f` is not a name or property chain), `AbortError` →
  `StopRetry` (+ TODO), `maxDelay: 2147483647` in place of `Infinity` when a delay could pass
  `setTimeout`'s limit, which p-retry capped at (ADR 41); `pLimit(n)` → `createLimiter({
  concurrency: n })` with `limit(fn, ...args)` → `limit.run(() => fn(...args))`, `activeCount` →
  `pending`, `pendingCount` → `size`, `clearQueue()` → `clear()`, `concurrency = n` →
  `setConcurrency(n)`, `limit.map` → `Promise.all(Array.from(items, …limit.run…))`,
  `limitFunction` → `createLimiter(…).wrap` (a `limit-deferred` TODO where `fn` or an argument
  may change before the task starts, ADR 41); `pThrottle({ limit, interval })` →
  `createLimiter({ rate: { limit, interval } })` with `throttle(fn)` → `throttle.wrap(fn)` (one
  limiter shared by every function the throttle wraps; `strict` dropped, the window difference in
  the summary; a literal `limit`/`interval` `createLimiter` rejects keeps the throttle with a
  TODO, ADR 41);
  `pDebounce` → `debounceAsync` (`before: true` → `leading: true, trailing: false`),
  `pDebounce.promise(fn)` → `dedupe(fn, { key: () => '' })`. Options without an equivalent
  (`onFailedAttempt`, `shouldConsumeRetry`, `unref`, `signal` of p-throttle/p-debounce,
  `onDelay`, `weight`, `after`) leave a TODO.
- **Imports**: ESM and `require` sources (namespace imports, dynamic imports and re-exports get a
  TODO); new names come from `'promisepilot'` in the file's module system, merged, aliased on a
  clash; references are resolved through scope; a source import is removed once unused; type-only
  uses keep their import with a TODO.
- **CLI** (`node:util` `parseArgs`, jscodeshift's documented `Runner.run`): `--dry`, `--print`,
  `--only <libs>`, `--parser <babel|ts|tsx|flow>` (default: per file, `ts`/`tsx`/`babel` by
  extension), `--extensions`, `--ignore-pattern`, `--run-in-band`, `--force`, `--silent`,
  `--help`, `--version`; paths default to `.`; `node_modules` and git-ignored files are skipped.
  `--print` prints instead of writing (it implies `--dry`). It refuses to write on a dirty git
  tree without `--force`, never edits `package.json`, prints a summary (changed files, TODOs by
  kind with locations, source packages still imported, notes, next steps) and exits `0`, `1` (a
  file failed) or `2` (usage error, dirty tree). The transform also appends one JSON line per
  file to a log the CLI passes it (`promisepilotLog`), because the runner forwards `api.stats`
  in dry runs only (ADR 41).
- **Package**: runtime dependency `jscodeshift ^17.4.1` only; exports the bin and `./transform`
  (CommonJS, for the jscodeshift CLI); Node ≥ 20; no size budget; fixture tests, idempotency,
  type-checked outputs, behaviour tests against the real p-* packages, 100 % coverage; Node 20
  smoke test of the built bin. Released by `scripts/release.mjs` from `0.0.0` with a minor
  changeset. `Needs: maintainer`: publish `0.0.0` by hand and add the trusted publisher.

#### Comparison with p-* and bottleneck (implemented)

ADR 42, §6.5. `bench/run.mjs` adds `bottleneck` to the limiter throughput suites (results by hand
in `docs/benchmarks.md`). `bench/compare.mjs` generates the README table (one row per job and
library: size, `AbortSignal`, abort while waiting, listeners left, composition) and the detailed
tables in `docs/benchmarks.md` between `<!-- comparison:start -->`/`<!-- comparison:end -->`
markers; CI fails when they are stale. Only measured cells; README prose claims nothing the table
does not show. **The comparison is implemented** (`pnpm --filter promisepilot compare`, CI's
`check` job runs `--check`), including the `p-memoize` row (issue #61: a caller that aborts while
sharing a call, listeners on a long-lived signal, and `latest(memoizeAsync(fn))` as its
composition). **The bottleneck throughput case is implemented** too: it runs with a fixed sample
count because one iteration takes minutes (ADR 42).

### Metrics

Weekly downloads, number of dependent packages, issues about cancellation and leak bugs (goal: zero open), bundle size does not grow above the budget.
