import pThrottle from 'p-throttle'

const throttle = pThrottle({ limit: 10, interval: 60_000, strict: true })
const loose = pThrottle({ limit: 1, interval: 1000, strict: 0 })

export const send = throttle(async (message) => message)
export const log = loose(async (line) => line)
