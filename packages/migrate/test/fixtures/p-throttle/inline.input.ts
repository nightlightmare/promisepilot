import pThrottle from 'p-throttle'

export const ping = pThrottle({ limit: 1, interval: 500 })(async (host: string) => host)

export function makePoller(fn: () => Promise<number>) {
  return pThrottle({ limit: 3, interval: 1000, strict: true })(fn)
}
