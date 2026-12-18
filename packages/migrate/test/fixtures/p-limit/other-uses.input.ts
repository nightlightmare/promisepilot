import pLimit, { type LimitFunction } from 'p-limit'

const make = pLimit
const typed: LimitFunction = pLimit(2)
const noConcurrency = pLimit({ rejectOnClear: true })
const spread = pLimit(...[2])

class Pool {
  limit = pLimit(2)
}

const adjusted = pLimit(2)
adjusted.concurrency += 1

const computed = pLimit(2)
export const active = computed['activeCount']

const generic = pLimit(2)
export const value = generic<[], number>(async () => 1)

export { make, typed, noConcurrency, spread, Pool }
