import pRetry, { makeRetriable } from 'p-retry'

// TODO(promisepilot-migrate): this use of p-retry is not converted: rewrite it with retry or retryable by hand
export default pRetry

// TODO(promisepilot-migrate): this use of p-retry is not converted: rewrite it with retry or retryable by hand
export const a = () => pRetry()

// TODO(promisepilot-migrate): this use of p-retry is not converted: rewrite it with retry or retryable by hand
export const b = (args: [() => Promise<number>]) => pRetry(...args)

// TODO(promisepilot-migrate): this use of p-retry is not converted: rewrite it with retry or retryable by hand
export const c = makeRetriable<(id: string) => Promise<string>>(async (id) => id)
