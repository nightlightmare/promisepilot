// TODO(promisepilot-migrate): a type from the source package is kept: use promisepilot's types instead
import pLimit, { type LimitFunction } from 'p-limit'

// TODO(promisepilot-migrate): this use of p-limit is not converted: rewrite it with createLimiter by hand
const make = pLimit
// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const typed: LimitFunction = pLimit(2)
// TODO(promisepilot-migrate): this use of p-limit is not converted: rewrite it with createLimiter by hand
const noConcurrency = pLimit({ rejectOnClear: true })
// TODO(promisepilot-migrate): this use of p-limit is not converted: rewrite it with createLimiter by hand
const spread = pLimit(...[2])

class Pool {
  // TODO(promisepilot-migrate): this use of p-limit is not converted: rewrite it with createLimiter by hand
  limit = pLimit(2)
}

// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const adjusted = pLimit(2)
adjusted.concurrency += 1

// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const computed = pLimit(2)
export const active = computed['activeCount']

// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const generic = pLimit(2)
export const value = generic<[], number>(async () => 1)

export { make, typed, noConcurrency, spread, Pool }
