import { pRetry } from 'p-retry'

// TODO(promisepilot-migrate): this use of p-retry is not converted: rewrite it with retry or retryable by hand
export const a = () => pRetry(async () => 1)
