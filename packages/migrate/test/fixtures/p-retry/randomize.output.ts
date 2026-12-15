import { retry } from 'promisepilot'

// TODO(promisepilot-migrate): jitter: 'full' waits a random 0-100 % of the delay (p-retry's randomize waited 100-200 %): check the delays
export const a = () => retry(async () => 1, { jitter: 'full', retries: 10, minDelay: 1000, maxDelay: Infinity })

// TODO(promisepilot-migrate): jitter: 'full' waits a random 0-100 % of the delay (p-retry's randomize waited 100-200 %): check the delays
export const b = (spread: boolean) => retry(async () => 2, { retries: 2, jitter: spread ? 'full' : 'none', minDelay: 1000, maxDelay: Infinity })
