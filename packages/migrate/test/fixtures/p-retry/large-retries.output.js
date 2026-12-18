import { retry } from 'promisepilot'

export const a = () => retry(async () => 1, { retries: 30, minDelay: 1000, maxDelay: 2147483647, jitter: 'none' })

export const b = (retries) => retry(async () => 2, { retries, minDelay: 1000, maxDelay: 2147483647, jitter: 'none' })

export const c = () => retry(async () => 3, { retries: 40, maxDelay: 2147483647, minDelay: 1000, jitter: 'none' })

export const d = () => retry(async () => 4, { retries: 3, maxDelay: Infinity, minDelay: 1000, jitter: 'none' })

export const e = () => retry(async () => 5, { retries: 30, maxDelay: 2147483647, minDelay: 1000, jitter: 'none' })
