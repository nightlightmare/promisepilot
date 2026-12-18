const pThrottle = require('p-throttle').default

module.exports = pThrottle({ limit: 1, interval: 500 })(async (host) => host)
