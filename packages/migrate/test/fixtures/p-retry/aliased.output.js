import { retry, retryable, StopRetry } from 'promisepilot'

export const a = () =>
  retry(async () => {
    // TODO(promisepilot-migrate): retry rejects with this StopRetry (p-retry rejected with the error it wrapped): check what catches it
    throw new StopRetry('no')
  }, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })

export const b = retryable(async () => 1, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
