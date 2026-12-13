---
'promisepilot': minor
---

Add the token bucket rate strategy (stage 2).

- `createLimiter({ rate: tokenBucket({ capacity, refillPerSec, initial }) })`: every task start takes one token; tokens refill continuously (fractions count) and never above `capacity`; `initial` defaults to `capacity`.
- A waiting task starts at the exact moment the next token is available, with one timer and no polling.
- `tokenBucket(...)` returns a `RateStrategy`, a spec rather than shared state: every limiter that gets it creates its own bucket.
- `rate: { limit, interval }` is still the sliding window, unchanged.
- The reserved and ignored `key` option of `limiter.run` is removed (it was never released); per-key limits will come with `createKeyedLimiter`.
- New exports from `promisepilot/limiter` and the root: `tokenBucket` and the `RateStrategy` and `TokenBucketOptions` types.
