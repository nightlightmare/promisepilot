import pRetry from 'p-retry'

export const a = () => pRetry(async () => 1, { randomize: true })

export const b = (spread: boolean) => pRetry(async () => 2, { retries: 2, randomize: spread })

export const c = (config: { randomize: boolean }) => pRetry(async () => 3, { randomize: config.randomize })

export const d = (a: boolean, b: boolean) => pRetry(async () => 4, { randomize: a && b })
