import pThrottle from 'p-throttle'

export const factory = pThrottle

export const destructured = ({ limit }) => pThrottle({ limit, interval: 1000 })(...[async () => 1])

const { length } = pThrottle({ limit: 1, interval: 1 })
export { length }
