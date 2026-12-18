import { createLimiter } from 'promisepilot'

export const ping = createLimiter({ rate: { limit: 1, interval: 500 } }).wrap(async (host: string) => host)

export function makePoller(fn: () => Promise<number>) {
  return createLimiter({ rate: { limit: 3, interval: 1000 } }).wrap(fn)
}
