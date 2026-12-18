import pThrottle from 'p-throttle'

const options = { limit: 2, interval: 1000 }
// TODO(promisepilot-migrate): p-throttle options other than a literal { limit, interval, strict } are not converted: this throttle is kept
const fromVariable = pThrottle(options)
export const a = fromVariable(async () => 1)

// TODO(promisepilot-migrate): p-throttle options other than a literal { limit, interval, strict } are not converted: this throttle is kept
const spread = pThrottle({ ...options, strict: true })
export const b = spread(async () => 2)

// TODO(promisepilot-migrate): p-throttle options other than a literal { limit, interval, strict } are not converted: this throttle is kept
const computed = pThrottle({ ['limit']: 2, interval: 1000 })
export const c = computed(async () => 3)

// TODO(promisepilot-migrate): p-throttle options other than a literal { limit, interval, strict } are not converted: this throttle is kept
const missing = pThrottle({ limit: 2 })
export const d = missing(async () => 4)

// TODO(promisepilot-migrate): p-throttle options other than a literal { limit, interval, strict } are not converted: this throttle is kept
const getter = pThrottle({
  get limit() {
    return 2
  },
  interval: 1000,
})
export const e = getter(async () => 5)

// TODO(promisepilot-migrate): p-throttle options other than a literal { limit, interval, strict } are not converted: this throttle is kept
const twoArguments = pThrottle({ limit: 2, interval: 1000 }, 'extra')
export const f = twoArguments(async () => 6)
