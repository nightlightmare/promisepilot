import type { Clock } from 'promisepilot'
import { debounceAsync } from 'promisepilot/timing'
import { useAsync, type FixedArgs, type NoArgs, type UseDebouncedAsyncResult } from './use-async'

export interface UseDebouncedAsyncOptions {
  /** Invoke on the first call of a burst. Default `false`. */
  leading?: boolean
  /** Invoke with the last call's arguments when the burst ends. Default `true`. */
  trailing?: boolean
  /** Longest time a call waits for a trailing invocation while calls keep coming, ms. */
  maxWait?: number
  /** Time source passed to `debounceAsync`, for tests. Default `defaultClock`. */
  clock?: Clock
}

/**
 * Debounces `fn` with `debounceAsync` and renders its state: `run(...args)` sets `pending` at once,
 * and only the latest call's result reaches `data` or `error`. Superseded, cancelled and unmounted
 * invocations never touch the state. `fn` gets an `AbortSignal` as its last argument; it aborts
 * when a newer invocation starts, on `cancel()`, on unmount and when `wait` or an option changes.
 */
export function useDebouncedAsync<F extends () => Promise<unknown>>(
  fn: F & NoArgs<F>,
  wait: number,
  opts?: UseDebouncedAsyncOptions,
): UseDebouncedAsyncResult<[], Awaited<ReturnType<F>>>
export function useDebouncedAsync<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>,
  wait: number,
  opts?: UseDebouncedAsyncOptions,
): UseDebouncedAsyncResult<A, T>
export function useDebouncedAsync<A extends unknown[], T>(
  fn: ((...args: A) => Promise<T>) & FixedArgs<A>,
  wait: number,
  opts?: UseDebouncedAsyncOptions,
): UseDebouncedAsyncResult<A, T>
export function useDebouncedAsync<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>,
  wait: number,
  opts: UseDebouncedAsyncOptions = {},
): UseDebouncedAsyncResult<A, T> {
  const { leading, trailing, maxWait, clock } = opts
  const [state, b] = useAsync<A, T>(
    fn,
    (f) =>
      debounceAsync(f, wait, { leading, trailing, maxWait, clock } as UseDebouncedAsyncOptions),
    [wait, leading, trailing, maxWait, clock],
  )
  return { ...state, run: b.run, cancel: b.cancel, flush: b.flush }
}
