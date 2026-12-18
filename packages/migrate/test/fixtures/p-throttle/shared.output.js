import { createLimiter } from 'promisepilot'

// One budget for both endpoints: two calls per second in total.
const throttle = createLimiter({ rate: { limit: 2, interval: 1000 } })

export const getUser = throttle.wrap(async (id) => fetch(`/users/${id}`))
export const getTeam = throttle.wrap(async (id) => fetch(`/teams/${id}`))
