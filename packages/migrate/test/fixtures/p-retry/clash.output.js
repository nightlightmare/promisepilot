import { retry as pilotRetry } from 'promisepilot'

const retry = { count: 0 }

export const a = () => pilotRetry(async () => ++retry.count, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
