import { retry } from 'promisepilot'

// TODO(promisepilot-migrate): onFailedAttempt has no exact equivalent: move it to onRetry (not called after the last attempt)
export const a = (log) =>
  retry(async () => 1, {
    onFailedAttempt: () => log(`failed:
  retrying`),
    retries: 10,
    minDelay: 1000,
    maxDelay: Infinity,
    jitter: 'none',
  })
