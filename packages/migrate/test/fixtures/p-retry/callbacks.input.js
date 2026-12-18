import pRetry from 'p-retry'

export function load(log) {
  return pRetry(async () => 1, {
    retries: 3,
    onFailedAttempt: ({ error, attemptNumber }) => log(error, attemptNumber),
    shouldConsumeRetry: ({ error }) => error.name !== 'RateLimitError',
    unref: true,
  })
}
