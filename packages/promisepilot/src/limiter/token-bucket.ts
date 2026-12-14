import { count, fail } from './count'
import type { RateStrategy } from './window'

export interface TokenBucketOptions {
  /** Most tokens the bucket holds: an integer ≥ 1. The largest burst of starts. */
  capacity: number
  /** Tokens added per second, continuously (fractions count): a finite number > 0. */
  refillPerSec: number
  /** Tokens when a limiter is created: a number in `[0, capacity]`. Default `capacity`. */
  initial?: number
}

/**
 * Token-bucket rate limit for `createLimiter({ rate })`. Every task start takes one token; tokens
 * refill continuously at `refillPerSec`, never above `capacity`. A waiting task starts at the exact
 * moment the next token is available. The result is a spec: every limiter that gets it creates its
 * own bucket, with `initial` tokens at its creation.
 */
export const tokenBucket = ({
  capacity,
  refillPerSec,
  initial = capacity,
}: TokenBucketOptions): RateStrategy => {
  count(capacity, 'capacity')
  // Ms to refill one token; finite and > 0 exactly when `refillPerSec` is.
  const step = 1000 / refillPerSec
  if (!(step > 0 && step < Infinity)) fail('refillPerSec')
  if (!(initial >= 0 && initial <= capacity)) fail('initial')
  const burst = (capacity - 1) * step
  // The bucket is kept as `full`, the time it is full again if nothing else starts (GCRA): at `now`
  // it holds `capacity - max(0, full - now) / step` tokens, so a start is allowed from
  // `full - burst` on. Waiting until exactly that time lets the timer land on it with no rounding.
  return (created) => {
    let full = created + (capacity - initial) * step
    return (now) => {
      const wait = full - burst - now
      if (wait > 0) return wait
      full = Math.max(full, now) + step
      return 0
    }
  }
}
