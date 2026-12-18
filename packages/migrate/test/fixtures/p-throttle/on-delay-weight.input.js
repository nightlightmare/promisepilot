import pThrottle from 'p-throttle'

const logged = pThrottle({ limit: 2, interval: 1000, onDelay: () => console.log('delayed') })
export const a = logged(async () => 1)

export const b = pThrottle({ limit: 10, interval: 1000, weight: (n) => n })(async (n) => n)
