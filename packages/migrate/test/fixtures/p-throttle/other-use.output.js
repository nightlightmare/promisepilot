import pThrottle from 'p-throttle'

// TODO(promisepilot-migrate): this use of p-throttle is not converted: rewrite it with createLimiter({ rate }) by hand
export const factory = pThrottle

// TODO(promisepilot-migrate): this throttle is used other than as throttle(fn): it is kept; convert it and its uses by hand
export const destructured = ({ limit }) => pThrottle({ limit, interval: 1000 })(...[async () => 1])

// TODO(promisepilot-migrate): this throttle is used other than as throttle(fn): it is kept; convert it and its uses by hand
const { length } = pThrottle({ limit: 1, interval: 1 })
export { length }
