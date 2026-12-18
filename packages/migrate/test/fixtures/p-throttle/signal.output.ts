import pThrottle from 'p-throttle'

const controller = new AbortController()
// TODO(promisepilot-migrate): signal, onDelay and weight have no promisepilot equivalent: this throttle is kept
const throttle = pThrottle({ limit: 2, interval: 1000, signal: controller.signal })

export const getUser = throttle(async (id: string) => id)
