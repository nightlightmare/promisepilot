import { createLimiter } from 'promisepilot'

const throttle = createLimiter({ rate: { limit: 10, interval: 60_000 } })

export const send = throttle.wrap(async (message) => message)
