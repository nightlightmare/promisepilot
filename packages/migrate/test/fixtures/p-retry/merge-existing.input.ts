import { sleep } from 'promisepilot'
import pRetry from 'p-retry'

export const a = () =>
  pRetry(async () => {
    await sleep(10)
    return 1
  })
