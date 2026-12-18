import pRetry from 'p-retry'

class HttpError extends Error {
  status = 500
}

export const a = () =>
  pRetry(async () => 1, {
    shouldRetry: ({ error, attemptNumber, retriesLeft }) =>
      error instanceof HttpError && attemptNumber < 3 && retriesLeft > 0,
  })

export const b = () =>
  pRetry(async () => 2, {
    retries: 4,
    shouldRetry({ error: e }) {
      return !(e instanceof HttpError) || e.status >= 500
    },
  })

export const c = () =>
  pRetry(async () => 3, { shouldRetry: async ({ attemptNumber: n }) => n < 2 })

export const d = () =>
  pRetry(async () => 4, { shouldRetry: function ({ retriesLeft }) { return retriesLeft > 1 } })

export const e = () =>
  pRetry(async () => 5, { shouldRetry: ({ error, retriesLeft: left }) => !(error instanceof HttpError) && left > 1 })

export const f = (_error: number) =>
  pRetry(async () => 6, { shouldRetry: ({ attemptNumber }) => attemptNumber < _error })
