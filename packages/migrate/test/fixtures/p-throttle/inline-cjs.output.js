const { createLimiter } = require('promisepilot')

module.exports = createLimiter({ rate: { limit: 1, interval: 500 } }).wrap(async (host) => host)
