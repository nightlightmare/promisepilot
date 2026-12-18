import { retry } from 'promisepilot'

const check = (context) => context.retriesLeft > 1

// TODO(promisepilot-migrate): shouldRetry now gets (error, { attempt, retriesLeft, elapsed }): rewrite it for these arguments
export const a = () => retry(async () => 1, { shouldRetry: (error) => error.retriesLeft > 1, retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })

// TODO(promisepilot-migrate): shouldRetry now gets (error, { attempt, retriesLeft, elapsed }): rewrite it for these arguments
export const b = () => retry(async () => 2, { shouldRetry: check, retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })

// TODO(promisepilot-migrate): shouldRetry now gets (error, { attempt, retriesLeft, elapsed }): rewrite it for these arguments
export const c = () => retry(async () => 3, { shouldRetry: ({ error, retryDelay }) => retryDelay < 100, retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
