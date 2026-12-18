import { retryable } from 'promisepilot'

declare const client: { get(path: string): Promise<string> }

// TODO(promisepilot-migrate): retryable calls fn without `this`: bind the method if it reads `this`
export const get = retryable(client.get, { retries: 2, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })

// TODO(promisepilot-migrate): retryable calls fn without `this`: bind the method if it reads `this`
export const save = retryable(async function (this: unknown, path: string) {
  return String(this) + path
}, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
