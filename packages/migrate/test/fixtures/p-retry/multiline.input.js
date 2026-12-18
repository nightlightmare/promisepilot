import pRetry from 'p-retry'

export const a = () =>
  pRetry(async () => 1, {
    retries: 2
  })

export const b = () =>
  pRetry(async () => 2, {
  })

export const c = () => pRetry(async () => 3, { retries: 1,
  factor: 3 })
