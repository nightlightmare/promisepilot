import { defaultClock, type Clock } from '../core/clock'
import type { RateStore } from './distributed'

/**
 * In-memory `RateStore`: the sliding window of `{ limit, interval }` per key, on `clock`. The
 * reference implementation of the contract, for tests and single-process use. Keys whose last
 * start is `interval` ms old are dropped by a sweep that runs on `take` at most once per
 * `interval`, so no timer runs and the cost per `take` stays constant on average.
 */
export function memoryRateStore(opts: { clock?: Clock } = {}): RateStore {
  const { clock = defaultClock } = opts
  // Start times per key, oldest first; `x` is when the last one expires.
  const keys = new Map<string, number[] & { x?: number }>()
  let sweep = 0
  return {
    async take(key, { limit, interval }) {
      const now = clock.now()
      if (now >= sweep) {
        for (const [k, s] of keys) if (s.x! <= now) keys.delete(k)
        sweep = now + interval
      }
      let s = keys.get(key)
      if (!s) keys.set(key, (s = []))
      while (s[0]! + interval <= now) s.shift()
      if (s.length >= limit) return s[s.length - limit]! + interval - now
      s.push(now)
      s.x = now + interval
      return 0
    },
  }
}
