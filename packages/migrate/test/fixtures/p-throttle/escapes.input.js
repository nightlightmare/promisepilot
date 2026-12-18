import pThrottle from 'p-throttle'

const throttle = pThrottle({ limit: 2, interval: 1000 })
export const getUser = throttle(async (id) => id)

// The throttle itself leaves this module: its callers would call a limiter object.
export { throttle }

const passed = pThrottle({ limit: 1, interval: 100 })
export const wrapAll = (fns) => fns.map(passed)
