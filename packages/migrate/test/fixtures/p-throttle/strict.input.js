import pThrottle from 'p-throttle'

const throttle = pThrottle({ limit: 10, interval: 60_000, strict: true })

export const send = throttle(async (message) => message)
