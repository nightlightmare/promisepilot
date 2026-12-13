import { defaultClock, type Clock } from '../core/clock'
import { QueueClearedError, toAbortError } from '../core/errors'
import { count } from './count'
import { pop, push, remove, type HeapNode } from './heap'
import { slidingWindow, type RateStrategy } from './window'

export interface LimiterOptions {
  /** Max tasks running at once: an integer ≥ 1 or `Infinity`. Default `Infinity`. */
  concurrency?: number
  /**
   * Rate limit: `{ limit, interval }` allows at most `limit` task starts in any sliding `interval`
   * ms; a `RateStrategy` such as `tokenBucket(...)` gives this limiter its own state of that strategy.
   */
  rate?: { limit: number; interval: number } | RateStrategy
  /** Start tasks as soon as they are queued. `false` starts paused; call `resume()`. Default `true`. */
  autoStart?: boolean
  /** Time source for the rate limit, for tests. Default `defaultClock`. */
  clock?: Clock
}

export interface RunOptions {
  /** Higher runs first; equal priorities run in insertion order. Default 0. */
  priority?: number
  /** Aborting removes a queued task from the queue, or rejects a running one and aborts its signal. */
  signal?: AbortSignal
  /** Reserved for per-key limits in a future version; ignored for now. */
  key?: string
}

export interface Limiter {
  /** Queues `fn` and settles with its result. `fn` gets `opts.signal` or, without one, a signal that never aborts. */
  run<T>(fn: (signal: AbortSignal) => Promise<T>, opts?: RunOptions): Promise<T>
  /** Wraps `fn` so that every call goes through `run`. The signature is kept. */
  wrap<A extends unknown[], T>(
    fn: (...args: A) => Promise<T>,
    opts?: { priority?: number },
  ): (...args: A) => Promise<T>
  /** Stops starting queued tasks. Running tasks are not affected. */
  pause(): void
  /** Starts queued tasks again after `pause()` or `autoStart: false`. */
  resume(): void
  /** Rejects every queued task with `QueueClearedError` (`cause` is `reason`). Running tasks are not affected. */
  clear(reason?: unknown): void
  /** Resolves when nothing is queued and nothing is running. */
  onIdle(): Promise<void>
  /** Resolves when nothing is queued (tasks may still be running). */
  onEmpty(): Promise<void>
  /** Number of queued tasks. */
  readonly size: number
  /** Number of running tasks. */
  readonly pending: number
  /** Changes `concurrency` on the fly; a higher limit starts queued tasks at once. */
  setConcurrency(n: number): void
}

interface Entry extends HeapNode {
  go(): unknown
  /** The task's `opts.signal`, if any. */
  a?: AbortSignal | undefined
  reject(error: unknown): void
}

const wake = (waiters: (() => void)[]): [] => {
  for (const resolve of waiters) resolve()
  return []
}

/** Creates a queue that limits how many tasks run at once and how often they start. */
export function createLimiter(opts: LimiterOptions = {}): Limiter {
  const { rate, clock = defaultClock } = opts
  let concurrency = count(opts.concurrency ?? Infinity, 'concurrency', true)
  // Every limiter gets its own rate state from the (stateless) strategy.
  const take = rate && (typeof rate == 'function' ? rate : slidingWindow(rate))(clock.now())
  const queue: Entry[] = []
  let seq = 0
  let pending = 0
  let paused = opts.autoStart === false
  let timer = false
  let idle: (() => void)[] = []
  let empty: (() => void)[] = []
  // Tasks (queued or running) per signal, with one `abort` listener per signal rather than per
  // task: many tasks on one signal subscribe in O(1) each and abort in O(n) together.
  const watched = new Map<AbortSignal, Set<Entry>>()
  const onAbort = ({ target }: Event) => {
    const signal = target as AbortSignal
    for (const entry of watched.get(signal)!) {
      // A queued task leaves the queue; a running one rejects at once but keeps its slot.
      remove(queue, entry)
      entry.reject(toAbortError(signal))
      // Deleting the current item while iterating a Set is safe; the last one drops the listener.
      unwatch(entry)
    }
    notify()
  }
  const unwatch = (entry: Entry) => {
    const { a } = entry
    const entries = watched.get(a!)
    if (entries?.delete(entry) && !entries.size) {
      watched.delete(a!)
      a!.removeEventListener('abort', onAbort)
    }
  }
  const notify = () => {
    if (!queue.length) {
      empty = wake(empty)
      if (!pending) idle = wake(idle)
    }
  }
  const drain = () => {
    // oxlint-disable-next-line no-unmodified-loop-condition -- a started task may call pause()
    while (!paused && queue.length && pending < concurrency) {
      if (take) {
        const wait = take(clock.now())
        if (wait > 0) {
          if (!timer) {
            timer = true
            clock.setTimeout(() => {
              timer = false
              drain()
            }, wait)
          }
          break
        }
      }
      pending++
      pop(queue)!.go()
    }
    notify()
  }
  const run = <T>(fn: (signal: AbortSignal) => Promise<T>, o: RunOptions = {}): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const { signal } = o
      if (signal?.aborted) return reject(toAbortError(signal))
      const entry: Entry = {
        p: o.priority ?? 0,
        s: seq++,
        i: -1,
        a: signal,
        reject,
        go: () =>
          new Promise<T>((r) => r(fn(signal ?? new AbortController().signal)))
            .then(resolve, reject)
            .then(() => {
              unwatch(entry)
              pending--
              drain()
            }),
      }
      if (signal) {
        const entries = watched.get(signal)
        if (entries) entries.add(entry)
        else {
          watched.set(signal, new Set([entry]))
          signal.addEventListener('abort', onAbort)
        }
      }
      push(queue, entry)
      drain()
    })

  return {
    run,
    wrap:
      (fn, o) =>
      (...args) =>
        run(() => fn(...args), o),
    pause() {
      paused = true
    },
    resume() {
      paused = false
      drain()
    },
    clear(reason) {
      for (const entry of queue.splice(0)) {
        unwatch(entry)
        entry.reject(new QueueClearedError('Queue cleared', { cause: reason }))
      }
      notify()
    },
    onIdle: () => new Promise((resolve) => (idle.push(resolve), notify())),
    onEmpty: () => new Promise((resolve) => (empty.push(resolve), notify())),
    get size() {
      return queue.length
    },
    get pending() {
      return pending
    },
    setConcurrency(n) {
      concurrency = count(n, 'concurrency', true)
      drain()
    },
  }
}
