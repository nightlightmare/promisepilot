import pThrottle from 'p-throttle'

// p-throttle accepts these values; createLimiter would throw a RangeError for them.
const none = pThrottle({ limit: 0, interval: 1000 })
export const a = none(async () => 1)

export const b = pThrottle({ limit: 1.5, interval: 1000 })(async () => 2)

const unthrottled = pThrottle({ limit: 2, interval: 0 })
export const c = unthrottled(async () => 3)

// Valid for createLimiter: an integer limit ≥ 1 and a finite interval > 0.
const fine = pThrottle({ limit: 1e3, interval: 0.5 })
export const d = fine(async () => 4)
