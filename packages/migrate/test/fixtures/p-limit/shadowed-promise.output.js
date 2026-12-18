import pLimit from 'p-limit'

const Promise = globalThis.Promise
// TODO(promisepilot-migrate): this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand
const limit = pLimit(2)

export const all = (items, mapper) => limit.map(items, mapper)
