// One descriptor per row of the comparison (ADR 42): the job, the library, the size entry, which
// call takes an AbortSignal, and adapters that drive the library through its documented API at
// the installed version. The scenarios themselves live in scenarios.mjs and are the same for
// every library; an adapter only says how to make the calls.
//
// promisepilot is loaded from the built `dist` (run `pnpm build` first; `pnpm compare` does).
import Bottleneck from 'bottleneck'
import pDebounce from 'p-debounce'
import pLimit from 'p-limit'
import pMemoize from 'p-memoize'
import PQueue from 'p-queue'
import pRetry from 'p-retry'
import pThrottle from 'p-throttle'

const dist = (file) => import(new URL(`../../dist/${file}`, import.meta.url).href)
const { retry } = await dist('retry.js')
const { createLimiter } = await dist('limiter.js')
const { latest } = await dist('timing.js')
const { memoizeAsync } = await dist('cache.js')

// The size entries: one generated file each (`console.log` keeps the import from being
// tree-shaken away). `from` is resolved from the temporary directory inside this package.
export const sizeEntries = {
  'promisepilot/retry': { import: '{ retry }', from: 'promisepilot/retry' },
  'promisepilot/limiter': { import: '{ createLimiter }', from: 'promisepilot/limiter' },
  'promisepilot/timing': { import: '{ debounceAsync }', from: 'promisepilot/timing' },
  'promisepilot/cache': { import: '{ memoizeAsync }', from: 'promisepilot/cache' },
  'p-retry': { import: 'x', from: 'p-retry' },
  'p-limit': { import: 'x', from: 'p-limit' },
  'p-queue': { import: 'x', from: 'p-queue' },
  'p-throttle': { import: 'x', from: 'p-throttle' },
  'p-debounce': { import: 'x', from: 'p-debounce' },
  'p-memoize': { import: 'x', from: 'p-memoize' },
  bottleneck: { import: 'x', from: 'bottleneck' },
  'bottleneck/light': { import: 'x', from: 'bottleneck/light' },
}

// Signals: 'call' (each call takes one), 'instance' (one signal for the function or queue,
// given when it is created), 'none'.
//
// Adapters (all optional; a missing one is a "—" cell):
// - `waiting.create(instanceSignal)` → `call(fn, callSignal?)`: runs `fn` through the library.
//   `kind` says what the wait is: 'queue' (concurrency 1 behind a running task), 'rate' (one
//   start per `wait` ms), 'retry' (one retry after a `wait` ms backoff), 'debounce' (`wait` ms).
//   Per-instance libraries take the instance signal and ignore `callSignal`.
// - `listeners(signal, n)`: performs `n` operations with one long-lived signal.
// - `composition.create(wait)` → `{ outer(attempt, signal), occupy(fn) }`: `outer` retries
//   `attempt(signal?)` once after a `wait` ms backoff, each attempt a task of a concurrency-1
//   limiter; `occupy` runs a task on the same limiter. The attempt gets the signal the library
//   hands it, or the outer signal (by closure) where the library hands it none.
//
// Memoize rows use their own scenarios:
// - `waiting` with `kind: 'shared'`: `create(fn)` → `call(callSignal?)` calls the memoized
//   `fn(sharedSignal)` with no other arguments (one key); two calls share one call of `fn`.
// - `composition` with `kind: 'latest'`: `create(fn)` → `{ latest(key), direct(key) }`: the
//   memoized `fn(key, sharedSignal)` behind `latest`, and the memoized function itself.

const BOTTLENECK_NOTE =
  '`bottleneck` takes no signal; `limiter.stop()` drops every waiting job of the limiter, and a job `expiration` fails a job that runs too long.'

const times = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))

const sequential = async (n, fn) => {
  for (let i = 0; i < n; i++) {
    // oxlint-disable-next-line no-await-in-loop -- one operation after another on one signal
    await fn(i)
  }
}

export const libraries = [
  {
    id: 'promisepilot retry',
    job: 'Retry',
    name: 'promisepilot `retry`',
    size: ['promisepilot/retry'],
    signal: 'call',
    operation: '`retry(fn, { signal })`',
    waiting: {
      kind: 'retry',
      create: (wait) => (fn, signal) =>
        retry(fn, { retries: 1, minDelay: wait, maxDelay: wait, jitter: 'none', signal }),
    },
    listeners: (signal, n) => sequential(n, () => retry(async () => 1, { signal })),
  },
  {
    id: 'p-retry',
    job: 'Retry',
    name: '`p-retry`',
    package: 'p-retry',
    size: ['p-retry'],
    signal: 'call',
    operation: '`pRetry(fn, { signal })`',
    waiting: {
      kind: 'retry',
      create: (wait) => (fn, signal) =>
        pRetry(fn, { retries: 1, minTimeout: wait, maxTimeout: wait, signal }),
    },
    listeners: (signal, n) => sequential(n, () => pRetry(async () => 1, { signal })),
  },
  {
    id: 'promisepilot createLimiter',
    job: 'Concurrency',
    name: 'promisepilot `createLimiter`',
    size: ['promisepilot/limiter'],
    signal: 'call',
    operation: '`limiter.run(fn, { signal })`',
    waiting: {
      kind: 'queue',
      create: () => {
        const limiter = createLimiter({ concurrency: 1 })
        return (fn, signal) => limiter.run(fn, { signal })
      },
    },
    listeners: (signal, n) => {
      const limiter = createLimiter({ concurrency: 4 })
      return Promise.all(times(n, () => limiter.run(async () => 1, { signal })))
    },
    composition: {
      family: 'promisepilot `retry` + `createLimiter`',
      create: (wait) => {
        const limiter = createLimiter({ concurrency: 1 })
        return {
          outer: (attempt, signal) =>
            retry(({ signal: s }) => limiter.run((s2) => attempt(s2), { signal: s }), {
              retries: 1,
              minDelay: wait,
              maxDelay: wait,
              jitter: 'none',
              signal,
            }),
          occupy: (fn) => limiter.run(fn),
        }
      },
    },
  },
  {
    id: 'p-limit',
    job: 'Concurrency',
    name: '`p-limit`',
    package: 'p-limit',
    size: ['p-limit'],
    signal: 'none',
    operation: '`limit(fn)`',
    note: '`p-limit` takes no signal; `limit.clearQueue()` drops every queued task.',
    composition: {
      family: '`p-retry` + `p-limit`',
      create: (wait) => {
        const limit = pLimit(1)
        return {
          outer: (attempt, signal) =>
            pRetry(() => limit(() => attempt(signal)), {
              retries: 1,
              minTimeout: wait,
              maxTimeout: wait,
              signal,
            }),
          occupy: (fn) => limit(fn),
        }
      },
    },
  },
  {
    id: 'p-queue',
    job: 'Concurrency',
    name: '`p-queue`',
    package: 'p-queue',
    size: ['p-queue'],
    signal: 'call',
    operation: '`queue.add(fn, { signal })`',
    waiting: {
      kind: 'queue',
      create: () => {
        const queue = new PQueue({ concurrency: 1 })
        return (fn, signal) => queue.add(fn, { signal })
      },
    },
    listeners: (signal, n) => {
      const queue = new PQueue({ concurrency: 4 })
      return Promise.all(times(n, () => queue.add(async () => 1, { signal })))
    },
    composition: {
      family: '`p-retry` + `p-queue`',
      create: (wait) => {
        const queue = new PQueue({ concurrency: 1 })
        return {
          outer: (attempt, signal) =>
            pRetry(() => queue.add(({ signal: s }) => attempt(s), { signal }), {
              retries: 1,
              minTimeout: wait,
              maxTimeout: wait,
              signal,
            }),
          occupy: (fn) => queue.add(fn),
        }
      },
    },
  },
  {
    id: 'bottleneck concurrency',
    job: 'Concurrency',
    name: '`bottleneck`',
    package: 'bottleneck',
    size: ['bottleneck', 'bottleneck/light'],
    signal: 'none',
    operation: '`limiter.schedule(fn)`',
    note: BOTTLENECK_NOTE,
    composition: {
      family: '`bottleneck` (`failed`-event retry)',
      create: (wait) => {
        const limiter = new Bottleneck({ maxConcurrent: 1 })
        let outerSignal
        limiter.on('failed', (_error, info) =>
          outerSignal?.aborted || info.retryCount >= 1 ? undefined : wait,
        )
        return {
          outer: (attempt, signal) => {
            outerSignal = signal
            return limiter.schedule(() => attempt(signal))
          },
          occupy: (fn) => limiter.schedule(fn),
        }
      },
    },
  },
  {
    id: 'promisepilot createLimiter rate',
    job: 'Rate limit',
    name: 'promisepilot `createLimiter` (`rate`)',
    size: ['promisepilot/limiter'],
    signal: 'call',
    operation: '`limiter.run(fn, { signal })`',
    waiting: {
      kind: 'rate',
      create: (wait) => {
        const limiter = createLimiter({ rate: { limit: 1, interval: wait } })
        return (fn, signal) => limiter.run(fn, { signal })
      },
    },
    listeners: (signal, n) => {
      const limiter = createLimiter({ rate: { limit: 1000, interval: 10 } })
      return Promise.all(times(n, () => limiter.run(async () => 1, { signal })))
    },
  },
  {
    id: 'p-throttle',
    job: 'Rate limit',
    name: '`p-throttle`',
    package: 'p-throttle',
    size: ['p-throttle'],
    signal: 'instance',
    operation: '`pThrottle({ limit, interval, signal })`',
    note: '`p-throttle` takes one signal per throttle: aborting it rejects every pending call of every function it throttles. It adds one `abort` listener per signal and removes it when the signal aborts or the throttled functions are garbage-collected.',
    waiting: {
      kind: 'rate',
      create: (wait, instanceSignal) => {
        const throttled = pThrottle({ limit: 1, interval: wait, signal: instanceSignal })((fn) =>
          fn(),
        )
        return (fn) => throttled(fn)
      },
    },
    listeners: (signal, n) => {
      const throttled = pThrottle({ limit: 1000, interval: 10, signal })(async () => 1)
      return Promise.all(times(n, () => throttled()))
    },
  },
  {
    id: 'bottleneck rate',
    job: 'Rate limit',
    name: '`bottleneck`',
    package: 'bottleneck',
    size: ['bottleneck', 'bottleneck/light'],
    signal: 'none',
    operation: '`limiter.schedule(fn)`',
    note: BOTTLENECK_NOTE,
  },
  {
    id: 'promisepilot debounceAsync',
    job: 'Debounce',
    name: 'promisepilot `debounceAsync`',
    size: ['promisepilot/timing'],
    signal: 'none',
    operation: '`debounced(...args)`',
    note: '`debounceAsync` takes no caller signal: `debounced.cancel()` rejects every waiting caller, and `fn` gets a signal that aborts when its invocation is superseded or cancelled.',
  },
  {
    id: 'p-debounce',
    job: 'Debounce',
    name: '`p-debounce`',
    package: 'p-debounce',
    size: ['p-debounce'],
    signal: 'instance',
    operation: '`pDebounce(fn, wait, { signal })`',
    note: '`p-debounce` takes one signal per debounced function: aborting it rejects every waiting call, and every later call rejects at once.',
    waiting: {
      kind: 'debounce',
      create: (wait, instanceSignal) => {
        const debounced = pDebounce((fn) => fn(), wait, { signal: instanceSignal })
        return (fn) => debounced(fn)
      },
    },
    listeners: async (signal, n) => {
      // Bursts of 100 calls, 1 ms apart: one debounced invocation per burst.
      const debounced = pDebounce(async () => 1, 1, { signal })
      await sequential(n / 100, () => Promise.all(times(100, () => debounced())))
    },
  },
  {
    id: 'promisepilot memoizeAsync',
    job: 'Memoize',
    name: 'promisepilot `memoizeAsync`',
    size: ['promisepilot/cache'],
    signal: 'call',
    operation: '`memoized(...args, signal)`',
    waiting: {
      kind: 'shared',
      // The caller signal is a trailing argument, never part of the key: a call without one
      // passes no argument at all (an explicit `undefined` would be a different key).
      create: (fn) => memoizeAsync((signal) => fn(signal)),
    },
    listeners: async (signal, n) => {
      // Bursts of 100 concurrent calls over 10 new keys: a miss and nine joins per key.
      const memoized = memoizeAsync(async (key) => key)
      await sequential(n / 100, (burst) =>
        Promise.all(times(100, (i) => memoized(burst * 10 + (i % 10), signal))),
      )
    },
    composition: {
      kind: 'latest',
      family: 'promisepilot `latest(memoizeAsync(fn))`',
      create: (fn) => {
        const memoized = memoizeAsync((key, signal) => fn(key, signal))
        return { latest: latest(memoized), direct: memoized }
      },
    },
  },
  {
    id: 'p-memoize',
    job: 'Memoize',
    name: '`p-memoize`',
    package: 'p-memoize',
    size: ['p-memoize'],
    signal: 'none',
    operation: '`memoized(...args)`',
    note: '`p-memoize` takes no signal: a caller cannot leave a shared call, and the call is never cancelled; `pMemoizeClear(memoized)` empties the cache.',
  },
]
