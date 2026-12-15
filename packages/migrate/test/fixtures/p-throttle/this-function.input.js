import pThrottle from 'p-throttle'

const throttle = pThrottle({ limit: 2, interval: 1000 })

export const counter = {
  count: 0,
  increment: throttle(async function () {
    return ++this.count
  }),
  read: throttle(async function () {
    return () => this.count
  }),
  plain: throttle(async function (n) {
    return n
  }),
}
