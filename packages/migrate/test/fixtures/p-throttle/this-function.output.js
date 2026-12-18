import { createLimiter } from 'promisepilot'

const throttle = createLimiter({ rate: { limit: 2, interval: 1000 } })

// TODO(promisepilot-migrate): the wrapped function no longer gets the caller's `this`: bind it to its object or rewrite it as an arrow function
export const counter = {
  count: 0,
  increment: throttle.wrap(async function () {
    return ++this.count
  }),
  read: throttle.wrap(async function () {
    return () => this.count
  }),
  plain: throttle.wrap(async function (n) {
    return n
  }),
}
