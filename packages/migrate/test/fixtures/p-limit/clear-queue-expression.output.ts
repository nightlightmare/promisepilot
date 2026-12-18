import { createLimiter } from 'promisepilot'

const strict = process.env.STRICT === '1'
const limit = createLimiter({ concurrency: 2 })

export const enqueue = (task: () => Promise<void>) => limit.run(() => task())

export function cancel() {
  // TODO(promisepilot-migrate): clear() rejects the queued calls with QueueClearedError (clearQueue() left them pending): handle that rejection where they are awaited
  limit.clear()
}
