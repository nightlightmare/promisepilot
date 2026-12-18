import pThrottle from 'p-throttle'

const options = { limit: 2, interval: 1000 }
const fromVariable = pThrottle(options)
export const a = fromVariable(async () => 1)

const spread = pThrottle({ ...options, strict: true })
export const b = spread(async () => 2)

const computed = pThrottle({ ['limit']: 2, interval: 1000 })
export const c = computed(async () => 3)

const missing = pThrottle({ limit: 2 })
export const d = missing(async () => 4)

const getter = pThrottle({
  get limit() {
    return 2
  },
  interval: 1000,
})
export const e = getter(async () => 5)

const twoArguments = pThrottle({ limit: 2, interval: 1000 }, 'extra')
export const f = twoArguments(async () => 6)
