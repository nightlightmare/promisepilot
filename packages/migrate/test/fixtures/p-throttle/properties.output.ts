import { createLimiter } from 'promisepilot'

const throttle = createLimiter({ rate: { limit: 2, interval: 1000 } })

export const save = throttle.wrap(async (data: string) => data)
const load = createLimiter({ rate: { limit: 1, interval: 100 } }).wrap(async () => 'loaded')

export function busy() {
  // TODO(promisepilot-migrate): isEnabled, queueSize and abort do not exist on a wrapped function: use the limiter's size, pause() or clear()
  return save.queueSize > 0
}

export function disable() {
  // TODO(promisepilot-migrate): isEnabled, queueSize and abort do not exist on a wrapped function: use the limiter's size, pause() or clear()
  load.isEnabled = false
}

// TODO(promisepilot-migrate): isEnabled, queueSize and abort do not exist on a wrapped function: use the limiter's size, pause() or clear()
export const stop = () => save.abort()
// TODO(promisepilot-migrate): isEnabled, queueSize and abort do not exist on a wrapped function: use the limiter's size, pause() or clear()
export const size = () => save["queueSize"]
