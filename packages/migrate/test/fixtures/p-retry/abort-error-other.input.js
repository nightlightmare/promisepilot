import pRetry, { AbortError } from 'p-retry'

export class NotFound extends AbortError {}

export const a = () =>
  pRetry(async () => {
    throw new AbortError('gone')
  })
