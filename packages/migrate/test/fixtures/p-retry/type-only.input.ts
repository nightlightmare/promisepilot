import pRetry, { type Options } from 'p-retry'

const options: Options = { retries: 2 }

export const a = () => pRetry(async () => 1, options)
