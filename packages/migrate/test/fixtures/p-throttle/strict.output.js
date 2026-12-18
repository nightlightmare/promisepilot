import { createLimiter } from 'promisepilot'

const throttle = createLimiter({ rate: { limit: 10, interval: 60_000 } })
const loose = createLimiter({ rate: { limit: 1, interval: 1000 } })

export const send = throttle.wrap(async (message) => message)
export const log = loose.wrap(async (line) => line)
