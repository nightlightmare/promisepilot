import { createLimiter } from 'promisepilot'

const limit = createLimiter({ concurrency: 1 })

export const enqueue = (task) => limit.run(() => task())

export function cancel() {
  // TODO(promisepilot-migrate): clear() rejects the queued calls with QueueClearedError (clearQueue() left them pending): handle that rejection where they are awaited
  limit.clear()
}
