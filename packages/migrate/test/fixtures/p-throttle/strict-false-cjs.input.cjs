const { default: throttler } = require('p-throttle')

const perMinute = throttler({ strict: false, interval: 60_000, limit: 10 })

module.exports = perMinute(async (message) => message)
