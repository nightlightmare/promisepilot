import { timed } from './engine'

const noop = () => {}

/**
 * Keeps only the latest call, like RxJS `switchMap`: every call runs `fn` at once and aborts the
 * previous call's signal; the previous caller rejects with `AbortError` immediately, so a stale
 * result never resolves. `fn` gets an `AbortSignal` as its last argument.
 */
export function latest<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>,
): ((...args: A) => Promise<T>) & { cancel(): void } {
  return timed(fn, false, (c) => c.run(), noop, noop)
}
