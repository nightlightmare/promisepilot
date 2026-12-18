import { retry } from 'promisepilot'

// TODO(promisepilot-migrate): maxRetryTime is now totalTimeout: it also aborts the running attempt and rejects with TimeoutError
export const a = () => retry(async () => 1, { totalTimeout: 5000, retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })

export const b = () => retry(async () => 2, { retries: 3, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
