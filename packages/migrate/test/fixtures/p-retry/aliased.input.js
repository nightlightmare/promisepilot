import retryIt, { makeRetriable as wrap, AbortError as Stop } from 'p-retry'

export const a = () =>
  retryIt(async () => {
    throw new Stop('no')
  })

export const b = wrap(async () => 1)
