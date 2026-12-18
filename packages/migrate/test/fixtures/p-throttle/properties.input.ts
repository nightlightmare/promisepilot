import pThrottle from 'p-throttle'

const throttle = pThrottle({ limit: 2, interval: 1000 })

export const save = throttle(async (data: string) => data)
const load = pThrottle({ limit: 1, interval: 100 })(async () => 'loaded')

export function busy() {
  return save.queueSize > 0
}

export function disable() {
  load.isEnabled = false
}

export const stop = () => save.abort()
export const size = () => save["queueSize"]
