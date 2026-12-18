import { retry } from 'promisepilot'

export const a = () => retry(async () => 1, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
