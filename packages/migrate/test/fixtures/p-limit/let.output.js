import { createLimiter } from 'promisepilot'

let limit = createLimiter({ concurrency: 2 })

export const enqueue = (task) => limit.run(() => task())
