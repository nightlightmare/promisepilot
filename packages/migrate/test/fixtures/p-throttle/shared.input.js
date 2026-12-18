import pThrottle from 'p-throttle'

// One budget for both endpoints: two calls per second in total.
const throttle = pThrottle({ limit: 2, interval: 1000 })

export const getUser = throttle(async (id) => fetch(`/users/${id}`))
export const getTeam = throttle(async (id) => fetch(`/teams/${id}`))
