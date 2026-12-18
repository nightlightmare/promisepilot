import pLimit from 'p-limit'

import { createLimiter } from 'promisepilot'

// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const passed = pLimit(1)
// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const returned = pLimit(2)
// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
export const exported = pLimit(3)
// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const otherMapper = pLimit(4)
const converted = createLimiter({ concurrency: 5 })

register(passed)

export function getLimiter() {
  return returned
}

export const mapped = (items, make) => otherMapper.map(items, make())

export const work = converted.run(() => fetch('/work'))

function register(limiter) {
  return limiter
}
