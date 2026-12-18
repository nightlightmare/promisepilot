import { retry } from 'promisepilot'
import pLimit from 'p-limit'

function createLimiter() {
  return 'mine'
}

const limit = pLimit(2)

export const job = limit(() => retry(async () => createLimiter()))
