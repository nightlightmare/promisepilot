import pLimit from 'p-limit'

const updated = pLimit(1)
const destructured = pLimit(1)
const nested = pLimit(1)
const looped = pLimit(1)
const inLoop = pLimit(1)
const chained = pLimit(1)
const unknown = pLimit(1)
const keyed = pLimit(1)

export function writes() {
  updated.activeCount++
  ;[destructured.concurrency] = [2]
  ;({ value: nested.concurrency = 2 } = {})
  for (looped.concurrency of [1, 2]) {}
  for (inLoop.concurrency in { 1: 1 }) {}
  unknown.onIdle()
  ;({ [keyed.concurrency]: keyed.concurrency } = {})
  return (chained.concurrency = 2)
}
