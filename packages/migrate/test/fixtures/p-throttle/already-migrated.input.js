import { createLimiter } from 'promisepilot'

const throttle = createLimiter({ rate: { limit: 2, interval: 1000 } })
export const getUser = throttle.wrap(async (id) => id)
// p-throttle is mentioned only in a comment.
