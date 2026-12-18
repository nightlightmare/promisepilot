import { pThrottle } from 'p-throttle'

import { createLimiter } from 'promisepilot'

const throttle = createLimiter({ rate: { limit: 2, interval: 1000 } })
export const a = throttle.wrap(async () => 1)

// TODO(promisepilot-migrate): this use of p-throttle is not converted: rewrite it with createLimiter({ rate }) by hand
export const b = pThrottle({ limit: 2, interval: 1000 })(async () => 2)
