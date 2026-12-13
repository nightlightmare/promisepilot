import { defaultClock, type Clock } from '../core/clock'
import { delay } from '../core/range'
import { timed, type DebouncedFn, type FixedArgs, type NoArgs } from './engine'

export type { DebouncedFn }

export interface DebounceOptions {
  /** Invoke on the first call of a burst. Default `false`. */
  leading?: boolean
  /** Invoke with the last call's arguments when the burst ends (`wait` ms without calls). Default `true`. */
  trailing?: boolean
  /** Longest time a call waits for a trailing invocation while calls keep coming, ms. */
  maxWait?: number
  /**
   * What happens to callers whose call was superseded by a newer one. `'share'` (default): they
   * get the newer invocation's result. `'reject'`: they reject with `AbortError` at once.
   */
  superseded?: 'share' | 'reject'
  /** Time source, for tests. Default `defaultClock`. */
  clock?: Clock
}

/**
 * Debounces an async function: calls within `wait` ms of each other form a burst that leads to a
 * single invocation (by default at its end, with the last call's arguments). `fn` gets an
 * `AbortSignal` as its last argument; it aborts when a newer invocation starts or on `cancel()`.
 * `fn` may omit the signal parameter if it has no optional or rest parameters.
 */
export function debounceAsync<F extends () => Promise<unknown>>(
  fn: F & NoArgs<F>,
  wait: number,
  opts?: DebounceOptions,
): DebouncedFn<[], Awaited<ReturnType<F>>>
export function debounceAsync<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>,
  wait: number,
  opts?: DebounceOptions,
): DebouncedFn<A, T>
export function debounceAsync<A extends unknown[], T>(
  fn: ((...args: A) => Promise<T>) & FixedArgs<A>,
  wait: number,
  opts?: DebounceOptions,
): DebouncedFn<A, T>
export function debounceAsync<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>,
  wait: number,
  opts: DebounceOptions = {},
): DebouncedFn<A, T> {
  const { leading, trailing = true, maxWait, clock = defaultClock } = opts
  delay(wait, 'wait')
  if (maxWait !== undefined) delay(maxWait, 'maxWait')
  let timer: unknown
  let maxTimer: unknown
  const clearMax = () => {
    if (maxTimer !== undefined) clock.clearTimeout(maxTimer)
    maxTimer = undefined
  }
  const clear = () => {
    if (timer !== undefined) clock.clearTimeout(timer)
    timer = undefined
  }
  const stop = () => {
    clear()
    clearMax()
  }
  return timed(
    fn,
    opts.superseded != 'reject',
    (c) => {
      if (timer === undefined && leading) c.run()
      clear()
      timer = clock.setTimeout(() => {
        stop()
        if (!c.has) return
        if (trailing) c.run()
        else c.drop()
      }, wait)
      if (c.has && trailing && maxWait !== undefined && maxTimer === undefined)
        maxTimer = clock.setTimeout(c.run, maxWait)
    },
    clearMax,
    stop,
  )
}
