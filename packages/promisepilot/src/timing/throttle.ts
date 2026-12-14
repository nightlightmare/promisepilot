import { defaultClock, type Clock } from '../core/clock'
import { delay } from '../core/range'
import { timed, type Control, type DebouncedFn, type FixedArgs, type NoArgs } from './engine'

export interface ThrottleOptions {
  /** Invoke at once when no invocation started in the last `interval` ms. Default `true`. */
  leading?: boolean
  /** Invoke with the last waiting call's arguments at the end of the interval. Default `true`. */
  trailing?: boolean
  /** Time source, for tests. Default `defaultClock`. */
  clock?: Clock
}

/**
 * Throttles an async function: invocations start at least `interval` ms apart. Calls made in
 * between wait for the next invocation (with the last call's arguments) and share its result.
 * `fn` gets an `AbortSignal` as its last argument; it aborts when a newer invocation starts or
 * on `cancel()`. `fn` may omit the signal parameter if it has no optional or rest parameters.
 */
export function throttleAsync<F extends () => Promise<unknown>>(
  fn: F & NoArgs<F>,
  interval: number,
  opts?: ThrottleOptions,
): DebouncedFn<[], Awaited<ReturnType<F>>>
export function throttleAsync<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>,
  interval: number,
  opts?: ThrottleOptions,
): DebouncedFn<A, T>
export function throttleAsync<A extends unknown[], T>(
  fn: ((...args: A) => Promise<T>) & FixedArgs<A>,
  interval: number,
  opts?: ThrottleOptions,
): DebouncedFn<A, T>
export function throttleAsync<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>,
  interval: number,
  opts: ThrottleOptions = {},
): DebouncedFn<A, T> {
  const { leading = true, trailing = true, clock = defaultClock } = opts
  delay(interval, 'interval')
  let timer: unknown
  const stop = () => {
    if (timer !== undefined) clock.clearTimeout(timer)
    timer = undefined
  }
  // Every invocation opens a window of `interval` ms; calls inside it wait for the window's end.
  const open = (c: Control) => {
    stop()
    timer = clock.setTimeout(() => {
      timer = undefined
      if (!c.has) return
      if (trailing) c.run()
      else c.drop()
    }, interval)
  }
  const onCall = (c: Control) => {
    if (timer !== undefined) return
    if (leading) c.run()
    else open(c)
  }
  return timed(fn, true, onCall, open, stop)
}
