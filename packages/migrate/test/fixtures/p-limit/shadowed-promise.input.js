import pLimit from 'p-limit'

const Promise = globalThis.Promise
const limit = pLimit(2)

export const all = (items, mapper) => limit.map(items, mapper)
