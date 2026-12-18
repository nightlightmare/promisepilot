import pThrottle from 'p-throttle'

export const exported = pThrottle({ limit: 2, interval: 1000 })

let reassigned = pThrottle({ limit: 2, interval: 1000 })
reassigned = pThrottle({ limit: 1, interval: 1000 })
export const a = reassigned(async () => 1)

const extraArgument = pThrottle({ limit: 2, interval: 1000 })
export const b = extraArgument(async () => 2, 'ignored')

const kept = pThrottle({ limit: 2, interval: 1000 })
export const c = kept(async () => 3)
