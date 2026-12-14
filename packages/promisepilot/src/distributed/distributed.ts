import { defaultClock, type Clock } from '../core/clock'
import { toAbortError } from '../core/errors'
import { fail, int } from '../core/range'
import { onAbort } from '../core/signals'

/** Sliding-window rate: at most `limit` starts in any `interval` ms. */
export interface RateRule {
  /** Starts per window: an integer ≥ 1. */
  limit: number
  /** Window length in ms: a finite number > 0. */
  interval: number
}

/** Shared rate state, such as Redis (`@promisepilot/redis`) or `memoryRateStore`. */
export interface RateStore {
  /**
   * Atomically, on the store's own clock: when fewer than `rule.limit` starts were recorded for
   * `key` in the last `rule.interval` ms, records one and resolves `0`; otherwise records nothing
   * and resolves the ms until a start may happen.
   */
  take(key: string, rule: RateRule): Promise<number>
}

/** Anything that runs a task with an optional signal: a `Limiter`, a breaker, `get(key)`. */
export interface Runner {
  run<T>(fn: (signal: AbortSignal) => Promise<T>, opts?: { signal?: AbortSignal }): Promise<T>
}

export interface DistributedLimiterOptions extends RateRule {
  /** Where starts are recorded; every process sharing it (and a key) shares the limit. */
  store: RateStore
  /** Prepended to every key in the store. Default `'promisepilot:'`. */
  prefix?: string
  /** Run tasks when the store fails instead of rejecting with its error. Default `false`. */
  failOpen?: boolean
  /** Timers for the waits the store returns. Default: the real clock. */
  clock?: Clock
}

export interface DistributedLimiter {
  /**
   * Waits until the store records a start for `key`, then calls `fn` and settles with its result.
   * `fn` gets `opts.signal` or, without one, a signal that never aborts. Aborting while waiting
   * rejects with `AbortError` at once; a started task is left to `fn` and its signal.
   */
  run<T>(
    key: string,
    fn: (signal: AbortSignal) => Promise<T>,
    opts?: { signal?: AbortSignal },
  ): Promise<T>
  /** `run` bound to `key`. */
  get(key: string): Runner
}

/** A caller waiting for a start: `w(true)` runs its task, `w(false, error)` rejects it. */
type Waiter = (go: boolean, error?: unknown) => void

/** A key's waiters in FIFO order; `t` holds the wait timer while one is set. */
type Queue = Set<Waiter> & { t?: [unknown] | undefined }

/**
 * Limits the rate of tasks per key across every process that shares `store` (ADR 33). Per key,
 * callers wait in FIFO order and only the first asks the store; a wait the store returns is one
 * timer, after which it asks again. Nothing is kept for a key nobody waits for. Concurrency is not
 * limited: compose a local `createLimiter` for that.
 */
export function createDistributedLimiter(opts: DistributedLimiterOptions): DistributedLimiter {
  const { store, limit, interval, prefix = 'promisepilot:', failOpen, clock = defaultClock } = opts
  int(limit, 'limit')
  if (!(interval > 0 && interval < Infinity)) fail('interval')
  const rule = { limit, interval }
  const keys = new Map<string, Queue>()

  // Asks the store for a start for the queue's first waiter (or drops the key if none is left).
  const next = (key: string, q: Queue) => {
    const [head] = q
    if (!head) return keys.delete(key)
    new Promise<number>((r) => r(store.take(prefix + key, rule))).then(
      (wait) => {
        if (wait > 0 && q.size) {
          q.t = [
            clock.setTimeout(() => {
              q.t = undefined
              next(key, q)
            }, wait),
          ]
          return
        }
        // A start recorded for an aborted head goes to the next waiter.
        const [first] = q
        if (wait > 0 || !first) return next(key, q)
        q.delete(first)
        first(true)
        next(key, q)
      },
      (error: unknown) => {
        // A failure answers the head that asked; whoever is next asks again.
        if (q.delete(head)) head(!!failOpen, error)
        next(key, q)
      },
    )
  }

  const run: DistributedLimiter['run'] = (key, fn, o) =>
    new Promise((resolve, reject) => {
      const signal = o?.signal
      if (signal?.aborted) return reject(toAbortError(signal))
      let q = keys.get(key)
      const fresh = !q
      if (!q) keys.set(key, (q = new Set()))
      const queue = q
      const off = onAbort(signal, () => {
        queue.delete(w)
        reject(toAbortError(signal!))
        // Nobody waits for a timer: clear it and forget the key.
        if (!queue.size && queue.t) {
          clock.clearTimeout(queue.t[0])
          keys.delete(key)
        }
      })
      const w: Waiter = (go, error) => {
        off()
        if (go) resolve((async () => fn(signal ?? new AbortController().signal))())
        else reject(error)
      }
      queue.add(w)
      if (fresh) next(key, queue)
    })

  return { run, get: (key) => ({ run: (fn, o) => run(key, fn, o) }) }
}
