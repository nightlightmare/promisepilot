import { defaultClock, type Clock } from '../core/clock'
import { QueueClearedError, toAbortError } from '../core/errors'
import { onAbort } from '../core/signals'
import { guard } from '../timeout'
import { pop, push, remove, type HeapNode } from './heap'
import { createWindow } from './window'

export interface LimiterOptions {
  /** Max tasks running at once: an integer ≥ 1 or `Infinity`. Default `Infinity`. */
  concurrency?: number
  /** Sliding-window rate limit: at most `limit` task starts in any `interval` ms. */
  rate?: { limit: number; interval: number }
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
  go(): void
  off(): void
  reject(error: unknown): void
}

const wake = (waiters: (() => void)[]): [] => {
  for (const resolve of waiters) resolve()
  return []
}

const fail = (what: string): never => {
  throw new RangeError(`Invalid ${what}`)
}

const count = (n: number, what: string, infinite?: boolean): number =>
  n >= 1 && (Number.isInteger(n) || (infinite && n === Infinity)) ? n : fail(what)

/** Creates a queue that limits how many tasks run at once and how often they start. */
export function createLimiter(opts: LimiterOptions = {}): Limiter {
  const { rate, clock = defaultClock } = opts
  let concurrency = count(opts.concurrency ?? Infinity, 'concurrency', true)
  const window =
    rate &&
    createWindow(
      count(rate.limit, 'rate.limit'),
      rate.interval > 0 && rate.interval < Infinity ? rate.interval : fail('rate.interval'),
    )
  const queue: Entry[] = []
  let seq = 0
  let pending = 0
  let paused = opts.autoStart === false
  let timer = false
  let idle: (() => void)[] = []
  let empty: (() => void)[] = []

  const notify = () => {
    if (!queue.length) {
      empty = wake(empty)
      if (!pending) idle = wake(idle)
    }
  }
  const drain = () => {
    // oxlint-disable-next-line no-unmodified-loop-condition -- a started task may call pause()
    while (!paused && queue.length && pending < concurrency) {
      if (window) {
        const wait = window.wait(clock.now())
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
        window.record(clock.now())
      }
      const entry = pop(queue)!
      entry.off()
      pending++
      entry.go()
    }
    notify()
  }
  const done = () => {
    pending--
    drain()
  }

  const run = <T>(fn: (signal: AbortSignal) => Promise<T>, o: RunOptions = {}): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const { signal } = o
      if (signal?.aborted) return reject(toAbortError(signal))
      const entry: Entry = {
        p: o.priority ?? 0,
        s: seq++,
        i: -1,
        reject,
        go() {
          const work = new Promise<T>((r) => r(fn(signal ?? new AbortController().signal)))
          // Settles at once on abort; the slot is held until `fn` itself settles.
          guard(work, undefined, signal, clock).then(resolve, reject)
          work.then(done, done)
        },
        off: onAbort(signal, () => {
          remove(queue, entry)
          reject(toAbortError(signal!))
          notify()
        }),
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
        entry.off()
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
