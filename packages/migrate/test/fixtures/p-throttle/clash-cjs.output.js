const { createLimiter: pilotCreateLimiter } = require('promisepilot')

function createLimiter() {
  return 'mine'
}

const throttle = pilotCreateLimiter({ rate: { limit: 2, interval: 1000 } })
module.exports = [createLimiter, throttle.wrap(async () => 1)]
