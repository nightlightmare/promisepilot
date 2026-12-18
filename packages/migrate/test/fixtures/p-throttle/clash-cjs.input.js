const pThrottle = require('p-throttle')

function createLimiter() {
  return 'mine'
}

const throttle = pThrottle({ limit: 2, interval: 1000 })
module.exports = [createLimiter, throttle(async () => 1)]
