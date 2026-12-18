import pThrottle from 'p-throttle'

// TODO(promisepilot-migrate): signal, onDelay and weight have no promisepilot equivalent: this throttle is kept
const logged = pThrottle({ limit: 2, interval: 1000, onDelay: () => console.log('delayed') })
export const a = logged(async () => 1)

// TODO(promisepilot-migrate): signal, onDelay and weight have no promisepilot equivalent: this throttle is kept
export const b = pThrottle({ limit: 10, interval: 1000, weight: (n) => n })(async (n) => n)
