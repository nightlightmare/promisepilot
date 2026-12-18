import pRetry from 'p-retry'

export const a = () => pRetry(async () => 1)

export function b(pRetry) {
  return pRetry(async () => 2)
}
