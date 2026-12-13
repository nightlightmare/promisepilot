---
'promisepilot': minor
---

Add adaptive concurrency, AIMD (stage 2).

- `aimd({ min, max, initial, decrease, isOverload })` returns a `ConcurrencyStrategy` for `createLimiter({ concurrency })`. The limit starts at `initial` (default `min`, 1) and every successful task adds `1 / current`, so it grows by one per full round of successes, up to `max` (default 64).
- An overload error (`isOverload`, default `retryOn.status(429, 503)`) sets the limit to `max(min, floor(current · decrease))` (default `decrease` 0.5), at most once per in-flight generation: a burst of concurrent 429s halves it once, not down to `min`. Other errors change nothing.
- `Limiter` has a new readonly `concurrency` getter with the current limit. `setConcurrency(n)` on an AIMD limiter switches it back to a fixed limit for good.
- `aimd()` is a spec: every limiter, and every key of a keyed limiter, keeps its own limit.
- New exports from `promisepilot/limiter` and the root: `aimd` and the `AimdOptions` and `ConcurrencyStrategy` types.
- Size: `createLimiter()` is now budgeted at 1.25 kB min+gzip (was 1.2 kB) for the getter and the strategy hook; `aimd` adds about 0.3 kB.
