import { latest } from 'promisepilot/timing'
import { useAsync, type FixedArgs, type NoArgs, type UseLatestAsyncResult } from './use-async'

/**
 * Keeps only the latest call of `fn` (`latest`, like RxJS `switchMap`) and renders its state:
 * `run(...args)` starts `fn` at once and aborts the previous invocation, whose result never
 * reaches the state. `fn` gets an `AbortSignal` as its last argument; it aborts when a newer
 * invocation starts, on `cancel()` and on unmount.
 */
export function useLatestAsync<F extends () => Promise<unknown>>(
  fn: F & NoArgs<F>,
): UseLatestAsyncResult<[], Awaited<ReturnType<F>>>
export function useLatestAsync<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>,
): UseLatestAsyncResult<A, T>
export function useLatestAsync<A extends unknown[], T>(
  fn: ((...args: A) => Promise<T>) & FixedArgs<A>,
): UseLatestAsyncResult<A, T>
export function useLatestAsync<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>,
): UseLatestAsyncResult<A, T> {
  const [state, b] = useAsync<A, T>(fn, latest, [])
  return { ...state, run: b.run, cancel: b.cancel }
}
