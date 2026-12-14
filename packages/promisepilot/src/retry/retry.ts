import { defaultClock, type Clock } from '../core/clock'
import { RetryError, StopRetry } from '../core/errors'
import { sleep } from '../core/sleep'
import { guard } from '../timeout'
import { backoff, type Jitter } from './backoff'
import { readRetryAfter } from './retry-after'

/** Where a retry run stands. `attempt` is 1-based; `elapsed` is ms since the run started. */
export interface AttemptContext {
  attempt: number
  retriesLeft: number
  elapsed: number
}

export interface RetryOptions {
  /** Retries after the first attempt. Default 3 (up to 4 attempts). */
  retries?: number
  /** Base delay in ms. Default 200. */
  minDelay?: number
  /** Upper bound for any delay, `Retry-After` included, in ms. Default 30 000. */
  maxDelay?: number
  /** Exponential growth factor. Default 2. */
  factor?: number
  /** Jitter strategy. Default `'full'`. */
  jitter?: Jitter
  /** Time limit for one attempt; a timed-out attempt fails with `TimeoutError` and may be retried. */
  attemptTimeout?: number
  /** Time limit for the whole run, pauses included; rejects with `TimeoutError`. */
  totalTimeout?: number
  /** Whether to retry a failed attempt; on `false` the run rejects with that error as is. */
  shouldRetry?: (err: unknown, ctx: AttemptContext) => boolean | Promise<boolean>
  /** Requested delay in ms, preferred over backoff. Default reads `Retry-After` and `BreakerOpenError.retryAfter`. */
  retryAfter?: (err: unknown) => number | undefined
  /** Called before each pause. */
  onRetry?: (err: unknown, ctx: AttemptContext & { delay: number }) => void
  signal?: AbortSignal
  /** Time source, for tests. Default `defaultClock`. */
  clock?: Clock
  /** Random source in `[0, 1)` for jitter, for tests. Default `Math.random`. */
  random?: () => number
}

/**
 * Calls `fn` until it resolves, waiting with exponential backoff between attempts.
 * Rejects with `RetryError` when retries run out, with the attempt's own error when
 * `shouldRetry` declines it, with a thrown `StopRetry` as is, with `AbortError` when `signal` aborts, and with `TimeoutError` when
 * `totalTimeout` passes. `fn` gets a signal that aborts on any of those and on `attemptTimeout`.
 */
export function retry<T>(
  fn: (ctx: AttemptContext & { signal: AbortSignal }) => Promise<T>,
  opts: RetryOptions = {},
): Promise<T> {
  const {
    retries = 3,
    minDelay = 200,
    maxDelay = 30_000,
    factor = 2,
    jitter = 'full',
    attemptTimeout,
    totalTimeout,
    shouldRetry,
    onRetry,
    signal,
    clock = defaultClock,
    random = Math.random,
  } = opts
  const retryAfter = opts.retryAfter ?? ((err: unknown) => readRetryAfter(err, clock.now()))
  const start = clock.now()
  // The whole run is guarded by `signal` and `totalTimeout`; `run` aborts with either.
  const loop = async (run: AbortSignal): Promise<T> => {
    const attempts: { error: unknown; at: number }[] = []
    let delay = minDelay
    for (let attempt = 1; ; attempt++) {
      const ctx = (): AttemptContext => ({
        attempt,
        retriesLeft: retries - attempt + 1,
        elapsed: clock.now() - start,
      })
      try {
        // Without `attemptTimeout` the attempt needs no guard of its own: the run's guard already
        // rejects as soon as `run` aborts, and a late result of `fn` is then ignored.
        // oxlint-disable-next-line no-await-in-loop -- attempts are sequential
        return await (attemptTimeout === undefined
          ? fn({ ...ctx(), signal: run })
          : guard(
              (s) => fn({ ...ctx(), signal: s }),
              attemptTimeout,
              run,
              clock,
              'attemptTimeout exceeded',
            ))
      } catch (error) {
        if (run.aborted || error instanceof StopRetry) throw error
        attempts.push({ error, at: clock.now() })
        const c = ctx()
        if (c.retriesLeft < 1) throw new RetryError(attempts)
        if (
          shouldRetry &&
          // oxlint-disable-next-line no-await-in-loop -- attempts are sequential
          !(await guard(async () => shouldRetry(error, c), undefined, run, clock))
        ) {
          throw error
        }
        const hinted = retryAfter(error)
        delay =
          hinted === undefined
            ? backoff(attempt, { minDelay, maxDelay, factor, jitter }, delay, random)
            : Math.min(maxDelay, Math.max(0, hinted))
        onRetry?.(error, { ...c, delay })
        // oxlint-disable-next-line no-await-in-loop -- attempts are sequential
        await sleep(delay, { signal: run, clock })
      }
    }
  }
  // Nothing can abort the run without `signal` and `totalTimeout`: skip the guard's listeners.
  return signal || totalTimeout !== undefined
    ? guard(loop, totalTimeout, signal, clock, 'totalTimeout exceeded')
    : loop(new AbortController().signal)
}

/** Wraps `fn` so that every call is retried with `opts`. The signature is kept. */
export function retryable<A extends unknown[], T>(
  fn: (...args: A) => Promise<T>,
  opts?: RetryOptions,
): (...args: A) => Promise<T> {
  return (...args) => retry(() => fn(...args), opts)
}
