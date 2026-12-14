import { count, fail } from './count'

/**
 * Rate limit spec for `createLimiter({ rate })`, made by `tokenBucket` (or built from
 * `{ limit, interval }`). A spec holds no state: every limiter calls it once with the current time
 * to create its own rate state, `take(now)`. `take` returns 0 when a task may start now (and counts
 * that start) or the ms to wait until one may. The call shape is internal and may change.
 */
export type RateStrategy = (now: number) => (now: number) => number

/**
 * Sliding-window rate limit: at most `limit` starts in any `interval` ms.
 * Each state keeps the last `limit` start times in a ring buffer; `head` points at the oldest.
 */
export const slidingWindow = (rate: { limit: number; interval: number }): RateStrategy => {
  const limit = count(rate.limit, 'rate.limit')
  const { interval } = rate
  if (!(interval > 0 && interval < Infinity)) fail('rate.interval')
  return () => {
    const starts: number[] = []
    let head = 0
    return (now) => {
      if (starts.length < limit) starts.push(now)
      else {
        const wait = starts[head]! + interval - now
        if (wait > 0) return wait
        starts[head] = now
        head = (head + 1) % limit
      }
      return 0
    }
  }
}
