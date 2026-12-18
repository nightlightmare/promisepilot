import pRetry from 'p-retry'

export const a = () => pRetry(async () => 1, { maxRetryTime: 5000 })

export const b = () => pRetry(async () => 2, { maxRetryTime: Infinity, retries: 3 })
