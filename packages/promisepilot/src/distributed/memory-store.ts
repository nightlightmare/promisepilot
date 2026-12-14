import { defaultClock, type Clock } from '../core/clock'
import type { RateStore } from './distributed'

/**
 * In-memory `RateStore`: the sliding window of `{ limit, interval }` per key, on `clock`. The
 * reference implementation of the contract, for tests and single-process use. A key is dropped
 * once its last start is `interval` ms old (checked on the next `take`, so no timer runs).
 */
export function memoryRateStore(opts: { clock?: Clock } = {}): RateStore {
  const { clock = defaultClock } = opts
  // Start times per key, oldest first. Map order is the order of each key's last start.
  const keys = new Map<string, number[] & { x?: number }>()
  return {
    async take(key, { limit, interval }) {
      const now = clock.now()
      // Drop keys whose last start has expired, from the least recently started on.
      for (const [k, s] of keys) {
        if (s.x! > now) break
        keys.delete(k)
      }
      const s = keys.get(key) ?? []
      while (s[0]! <= now - interval) s.shift()
      if (s.length >= limit) return s[s.length - limit]! + interval - now
      s.push(now)
      s.x = now + interval
      keys.delete(key)
      keys.set(key, s)
      return 0
    },
  }
}
