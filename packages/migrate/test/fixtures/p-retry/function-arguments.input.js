import pRetry from 'p-retry'

export const a = () =>
  pRetry(async function (n) {
    return arguments.length + n
  })

export const b = () => pRetry(async (n = 1) => n)

export const attempt = async (n) => n

export const c = () => pRetry(attempt)
