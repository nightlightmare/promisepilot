import pRetry from 'p-retry'

const base = { retries: 3 }

export const a = (options) => pRetry(async () => 1, options)

export const b = () => pRetry(async () => 2, { ...base, minTimeout: 50 })

export const c = () => pRetry(async () => 3, { forever: true })
