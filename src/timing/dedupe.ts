import { defaultClock, type Clock } from '../core/clock'
import { fail } from '../core/range'

export interface DedupeOptions<A extends unknown[]> {
  /** Cache key of a call. Default: `JSON.stringify` of the arguments. */
  key?: (...args: A) => string
  /** How long a successful result is reused after it settles, ms (`Infinity`: forever). Default `0`. */
  ttl?: number
  /** Time source for `ttl`, for tests. Default `defaultClock`. */
  clock?: Clock
}

/**
 * Joins concurrent calls with the same key into one call of `fn`: they all get the same result.
 * With `ttl`, a successful result is also reused for `ttl` ms after it settled. Errors are never
 * cached: the key is released as soon as the call fails.
 */
export function dedupe<A extends unknown[], T>(
  fn: (...args: A) => Promise<T>,
  opts: DedupeOptions<A> = {},
): (...args: A) => Promise<T> {
  const { key = (...args: A) => JSON.stringify(args), ttl = 0, clock = defaultClock } = opts
  if (!(ttl >= 0)) fail('ttl')
  const cache = new Map<string, Promise<T>>()
  return async (...args) => {
    const k = key(...args)
    let p = cache.get(k)
    if (!p) {
      cache.set(k, (p = new Promise<T>((r) => r(fn(...args)))))
      const release = () => cache.delete(k)
      p.then(() => {
        if (!ttl) release()
        else if (ttl < Infinity) clock.setTimeout(release, ttl)
      }, release)
    }
    return p
  }
}
