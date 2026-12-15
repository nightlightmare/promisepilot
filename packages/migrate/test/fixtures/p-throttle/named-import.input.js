import { default as throttler, pThrottle } from 'p-throttle'

const throttle = throttler({ limit: 2, interval: 1000 })
export const a = throttle(async () => 1)

export const b = pThrottle({ limit: 2, interval: 1000 })(async () => 2)
