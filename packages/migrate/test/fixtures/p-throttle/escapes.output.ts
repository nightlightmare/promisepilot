import pThrottle from 'p-throttle'

import { createLimiter } from 'promisepilot'

// TODO(promisepilot-migrate): this throttle is used other than as throttle(fn): it is kept; convert it and its uses by hand
export const exported = pThrottle({ limit: 2, interval: 1000 })

// TODO(promisepilot-migrate): this throttle is used other than as throttle(fn): it is kept; convert it and its uses by hand
let reassigned = pThrottle({ limit: 2, interval: 1000 })
// TODO(promisepilot-migrate): this throttle is used other than as throttle(fn): it is kept; convert it and its uses by hand
reassigned = pThrottle({ limit: 1, interval: 1000 })
export const a = reassigned(async () => 1)

// TODO(promisepilot-migrate): this throttle is used other than as throttle(fn): it is kept; convert it and its uses by hand
const extraArgument = pThrottle({ limit: 2, interval: 1000 })
export const b = extraArgument(async () => 2, 'ignored')

const kept = createLimiter({ rate: { limit: 2, interval: 1000 } })
export const c = kept.wrap(async () => 3)
