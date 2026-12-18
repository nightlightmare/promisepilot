import pRetry from 'p-retry'

const check = (context) => context.retriesLeft > 1

export const a = () => pRetry(async () => 1, { shouldRetry: (error) => error.retriesLeft > 1 })

export const b = () => pRetry(async () => 2, { shouldRetry: check })

export const c = () => pRetry(async () => 3, { shouldRetry: ({ error, retryDelay }) => retryDelay < 100 })
