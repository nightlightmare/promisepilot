const { createLimiter } = require('promisepilot')

const perMinute = createLimiter({ rate: { interval: 60_000, limit: 10 } })

module.exports = perMinute.wrap(async (message) => message)
