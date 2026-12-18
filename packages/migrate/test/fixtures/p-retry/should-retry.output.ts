import { retry } from 'promisepilot'

class HttpError extends Error {
  status = 500
}

export const a = () =>
  retry(async () => 1, {
    shouldRetry: (error, { attempt: attemptNumber, retriesLeft }) => error instanceof HttpError && attemptNumber < 3 && retriesLeft > 0,
    retries: 10,
    minDelay: 1000,
    maxDelay: Infinity,
    jitter: 'none',
  })

export const b = () =>
  retry(async () => 2, {
    retries: 4,
    shouldRetry(e) {
      return !(e instanceof HttpError) || e.status >= 500
    },
    minDelay: 1000,
    maxDelay: Infinity,
    jitter: 'none',
  })

export const c = () =>
  retry(async () => 3, { shouldRetry: async (_error, { attempt: n }) => n < 2, retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })

export const d = () =>
  retry(async () => 4, { shouldRetry: function(_error, { retriesLeft }) { return retriesLeft > 1 }, retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })

export const e = () =>
  retry(async () => 5, { shouldRetry: (error, { retriesLeft: left }) => !(error instanceof HttpError) && left > 1, retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })

export const f = (_error: number) =>
  retry(async () => 6, { shouldRetry: (_error2, { attempt: attemptNumber }) => attemptNumber < _error, retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
