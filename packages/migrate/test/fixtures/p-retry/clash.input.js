import pRetry from 'p-retry'

const retry = { count: 0 }

export const a = () => pRetry(async () => ++retry.count)
