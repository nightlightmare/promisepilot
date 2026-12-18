import pLimit from 'p-limit'

const passed = pLimit(1)
const returned = pLimit(2)
export const exported = pLimit(3)
const otherMapper = pLimit(4)
const converted = pLimit(5)

register(passed)

export function getLimiter() {
  return returned
}

export const mapped = (items, make) => otherMapper.map(items, make())

export const work = converted(() => fetch('/work'))

function register(limiter) {
  return limiter
}
