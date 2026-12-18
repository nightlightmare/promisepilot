import pLimit from 'p-limit'

// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const updated = pLimit(1)
// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const destructured = pLimit(1)
// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const nested = pLimit(1)
// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const looped = pLimit(1)
// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const inLoop = pLimit(1)
// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const chained = pLimit(1)
// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const unknown = pLimit(1)
// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const keyed = pLimit(1)

export function writes() {
  updated.activeCount++
  ;[destructured.concurrency] = [2]
  ;({ value: nested.concurrency = 2 } = {})
  for (looped.concurrency of [1, 2]) {}
  for (inLoop.concurrency in { 1: 1 }) {}
  unknown.onIdle()
  ;({ [keyed.concurrency]: keyed.concurrency } = {})
  return (chained.concurrency = 2)
}
