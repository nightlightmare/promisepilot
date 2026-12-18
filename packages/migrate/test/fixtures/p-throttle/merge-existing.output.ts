import { createLimiter as limiterFor, retry, debounceAsync } from 'promisepilot'

const createLimiter = 'taken'
const throttle = limiterFor({ rate: { limit: 2, interval: 1000 } })

// TODO(promisepilot-migrate): fn now gets an AbortSignal as an extra last argument: check it has no optional or rest parameter
export const search = debounceAsync(throttle.wrap(async (q: string) => retry(async () => [q, createLimiter])), 300)
export const other = limiterFor({ concurrency: 1 })
