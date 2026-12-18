import pThrottle from 'p-throttle'

export function client(fetchUser, fetchTeam) {
  const throttle = pThrottle({ limit: 2, interval: 1000 })
  return { user: throttle(fetchUser), team: throttle(fetchTeam) }
}

export function shadowed(throttle) {
  return throttle(async () => 1)
}
