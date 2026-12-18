import { sleep, retry } from 'promisepilot'

export const a = () =>
  retry(async () => {
    await sleep(10)
    return 1
  }, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
