import pRetry from 'p-retry'

export const a = (log) =>
  pRetry(async () => 1, {
    onFailedAttempt: () => log(`failed:
  retrying`),
  })
