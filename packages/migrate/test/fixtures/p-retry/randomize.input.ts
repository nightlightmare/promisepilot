import pRetry from 'p-retry'

export const a = () => pRetry(async () => 1, { randomize: true })

export const b = (spread: boolean) => pRetry(async () => 2, { retries: 2, randomize: spread })
