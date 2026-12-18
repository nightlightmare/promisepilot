import { createLimiter } from 'promisepilot'

export function client(fetchUser, fetchTeam) {
  const throttle = createLimiter({ rate: { limit: 2, interval: 1000 } })
  return { user: throttle.wrap(fetchUser), team: throttle.wrap(fetchTeam) }
}

export function shadowed(throttle) {
  return throttle(async () => 1)
}
