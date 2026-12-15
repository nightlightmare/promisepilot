import { createLimiter as limiterFor, retry } from 'promisepilot'
import pThrottle from 'p-throttle'
import pDebounce from 'p-debounce'

const createLimiter = 'taken'
const throttle = pThrottle({ limit: 2, interval: 1000 })

export const search = pDebounce(throttle(async (q: string) => retry(async () => [q, createLimiter])), 300)
export const other = limiterFor({ concurrency: 1 })
