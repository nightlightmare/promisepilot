import { retry } from 'promisepilot'

export const a = () =>
  retry(async () => 1, {
    retries: 2,
    minDelay: 1000,
    maxDelay: Infinity,
    jitter: 'none'
  })

export const b = () =>
  retry(async () => 2, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })

export const c = () => retry(async () => 3, { retries: 1, factor: 3, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
