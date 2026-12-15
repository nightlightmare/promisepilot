import { retry } from 'promisepilot'

export function load(log) {
  // TODO(promisepilot-migrate): onFailedAttempt has no exact equivalent: move it to onRetry (not called after the last attempt)
  // TODO(promisepilot-migrate): shouldConsumeRetry has no promisepilot equivalent: every failed attempt now uses a retry
  // TODO(promisepilot-migrate): unref has no promisepilot equivalent: a pending retry keeps the process alive
  return retry(async () => 1, {
      retries: 3,
      onFailedAttempt: ({ error, attemptNumber }) => log(error, attemptNumber),
      shouldConsumeRetry: ({ error }) => error.name !== 'RateLimitError',
      unref: true,
      minDelay: 1000,
      maxDelay: Infinity,
      jitter: 'none',
    })
}
