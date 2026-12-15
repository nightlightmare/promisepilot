import pThrottle from 'p-throttle'

const controller = new AbortController()
const throttle = pThrottle({ limit: 2, interval: 1000, signal: controller.signal })

export const getUser = throttle(async (id: string) => id)
