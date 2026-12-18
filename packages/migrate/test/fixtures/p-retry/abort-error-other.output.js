import { AbortError } from 'p-retry'

import { retry } from 'promisepilot'

// TODO(promisepilot-migrate): this use of p-retry is not converted: rewrite it with retry or retryable by hand
export class NotFound extends AbortError {}

export const a = () =>
  retry(async () => {
    // TODO(promisepilot-migrate): this use of p-retry is not converted: rewrite it with retry or retryable by hand
    throw new AbortError('gone')
  }, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
