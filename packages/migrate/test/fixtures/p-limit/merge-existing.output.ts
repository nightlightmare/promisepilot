import { retry, createLimiter as pilotCreateLimiter } from 'promisepilot'

function createLimiter() {
  return 'mine'
}

const limit = pilotCreateLimiter({ concurrency: 2 })

export const job = limit.run(() => retry(async () => createLimiter()))
