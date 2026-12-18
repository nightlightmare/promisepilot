import { pRetry } from 'p-retry'

export const a = () => pRetry(async () => 1)
