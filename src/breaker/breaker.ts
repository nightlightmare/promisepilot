import type { Clock } from '../core/clock'
import { BreakerOpenError } from '../core/errors'
import { delay, int } from '../core/range'
import { throwIfAborted } from '../core/signals'

export type BreakerState = 'closed' | 'open' | 'half-open'

export interface BreakerOptions {
  /** Consecutive failures that open the breaker: an integer ≥ 1. Default 5. */
  failureThreshold?: number
  /** Time in ms the breaker stays open before it lets trial calls through. Default 30 000. */
  resetTimeout?: number
  /** Trial calls allowed in half-open: an integer ≥ 1. All must succeed to close. Default 1. */
  halfOpenMax?: number
  /**
   * Whether an error counts as a failure. Default: every error except an `AbortError` (any error
   * named `'AbortError'`, so the `DOMException` of an aborted `fetch` too).
   */
  isFailure?: (err: unknown) => boolean
  /** Time source, for tests; only `now()` is used. Default `defaultClock`. */
  clock?: Clock
}

export interface Breaker {
  /**
   * Calls `fn` and settles with its result, unless the breaker is open (or half-open with every
   * trial place taken): then it rejects at once with `BreakerOpenError` and `fn` is not called.
   * `fn` gets `opts.signal` or, without one, a signal that never aborts. An already aborted signal
   * rejects with `AbortError` without calling `fn`; later aborts are left to `fn`. An `AbortError`
   * is not a failure by default.
   */
  run<T>(fn: (signal: AbortSignal) => Promise<T>, opts?: { signal?: AbortSignal }): Promise<T>
  /** Wraps `fn` so that every call goes through `run`. The signature is kept. */
  wrap<A extends unknown[], T>(fn: (...args: A) => Promise<T>): (...args: A) => Promise<T>
  /** Current state. An open breaker reads `'half-open'` once `resetTimeout` has passed. */
  readonly state: BreakerState
  /** Calls `cb` with the new state on every change. Returns a function that unsubscribes. */
  subscribe(cb: (state: BreakerState) => void): () => void
  /** Forces the breaker closed and clears its counters; calls in flight no longer count. */
  reset(): void
}

// Outcomes of a call: a counted failure, a success, or neither.
const NEUTRAL = 0
const FAILED = 1
const PASSED = 2

/**
 * Creates a circuit breaker: after `failureThreshold` consecutive failures it opens and rejects
 * calls with `BreakerOpenError` for `resetTimeout` ms, then lets `halfOpenMax` trial calls through
 * (half-open). They all succeed → closed; any of them fails → open again.
 */
export function createBreaker(opts: BreakerOptions = {}): Breaker {
  const { isFailure = (err: unknown) => (err as Error | null)?.name != 'AbortError', clock } = opts
  // Only `now()` is used, so the default needs no timers.
  const now = clock ? () => clock.now() : Date.now
  const threshold = int(opts.failureThreshold ?? 5, 'failureThreshold')
  const resetTimeout = delay(opts.resetTimeout ?? 30_000, 'resetTimeout')
  const halfOpenMax = int(opts.halfOpenMax ?? 1, 'halfOpenMax')
  const listeners = new Set<(state: BreakerState) => void>()
  let state: BreakerState = 'closed'
  // Closed: consecutive failures. Half-open: trials that succeeded.
  let n = 0
  // Half-open: trials let through, minus those that ended neutral.
  let trials = 0
  // When the breaker last changed state (or was reset).
  let since = 0
  // Bumped on every transition and reset, so outcomes of older calls are ignored.
  let gen = 0

  const to = (next: BreakerState) => {
    gen++
    n = trials = 0
    since = now()
    if (next != state) {
      state = next
      // A copy: a listener subscribed while notifying is only called from the next change on.
      // oxlint-disable-next-line unicorn/no-useless-spread -- the copy is intentional
      for (const cb of [...listeners]) {
        try {
          cb(next)
        } catch (error) {
          // Isolated like an EventTarget listener: report the error without stopping the others.
          queueMicrotask(() => {
            throw error
          })
        }
      }
    }
  }
  const check = () => {
    if (state == 'open' && now() - since >= resetTimeout) to('half-open')
  }
  const record = (g: number, outcome: number) => {
    if (g != gen) return
    if (outcome == FAILED) {
      if (state != 'closed' || ++n >= threshold) to('open')
    } else if (outcome == PASSED) {
      if (state == 'closed') n = 0
      else if (++n >= halfOpenMax) to('closed')
    } else if (state != 'closed') trials--
  }

  const run = <T>(
    fn: (signal: AbortSignal) => Promise<T>,
    { signal }: { signal?: AbortSignal } = {},
  ): Promise<T> => {
    check()
    if (state == 'open' || (state != 'closed' && trials >= halfOpenMax)) {
      return Promise.reject(
        new BreakerOpenError(state == 'open' ? since + resetTimeout - now() : 0),
      )
    }
    if (state != 'closed') trials++
    const g = gen
    return new Promise<T>((r) => {
      // An already aborted signal never reaches fn; the AbortError is neutral, like any other.
      throwIfAborted(signal)
      r(fn(signal ?? new AbortController().signal))
    }).then(
      (value) => {
        record(g, PASSED)
        return value
      },
      (error: unknown) => {
        let outcome = FAILED
        try {
          if (!isFailure(error)) outcome = NEUTRAL
        } catch (thrown) {
          // A throwing `isFailure` counts the call as failed and rejects it with its own error.
          error = thrown
        }
        record(g, outcome)
        throw error
      },
    )
  }

  return {
    run,
    wrap:
      (fn) =>
      (...args) =>
        run(() => fn(...args)),
    get state() {
      check()
      return state
    },
    subscribe(cb) {
      // Like `addEventListener`: subscribing the same function again has no effect.
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    reset: () => to('closed'),
  }
}
