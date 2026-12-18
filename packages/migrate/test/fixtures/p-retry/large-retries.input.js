import pRetry from 'p-retry'

export const a = () => pRetry(async () => 1, { retries: 30 })

export const b = (retries) => pRetry(async () => 2, { retries })

export const c = () => pRetry(async () => 3, { retries: 40, maxTimeout: Infinity })

export const d = () => pRetry(async () => 4, { retries: 3, maxTimeout: Infinity })

export const e = () => pRetry(async () => 5, { retries: 30, maxTimeout: 3e9 })
