import { retry } from 'promisepilot'

// TODO(promisepilot-migrate): jitter: 'full' waits a random 0-100 % of the delay (p-retry's randomize waited 100-200 %): check the delays
export const a = () => retry(async () => 1, { jitter: 'full', retries: 10, minDelay: 1000, maxDelay: Infinity })

// TODO(promisepilot-migrate): jitter: 'full' waits a random 0-100 % of the delay (p-retry's randomize waited 100-200 %): check the delays
export const b = (spread: boolean) => retry(async () => 2, { retries: 2, jitter: spread ? 'full' : 'none', minDelay: 1000, maxDelay: Infinity })

// TODO(promisepilot-migrate): jitter: 'full' waits a random 0-100 % of the delay (p-retry's randomize waited 100-200 %): check the delays
export const c = (config: { randomize: boolean }) => retry(async () => 3, { jitter: config.randomize ? 'full' : 'none', retries: 10, minDelay: 1000, maxDelay: Infinity })

// TODO(promisepilot-migrate): jitter: 'full' waits a random 0-100 % of the delay (p-retry's randomize waited 100-200 %): check the delays
export const d = (a: boolean, b: boolean) => retry(async () => 4, { jitter: (a && b) ? 'full' : 'none', retries: 10, minDelay: 1000, maxDelay: Infinity })
