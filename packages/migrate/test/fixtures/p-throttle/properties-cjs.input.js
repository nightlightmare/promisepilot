const pThrottle = require('p-throttle')

const throttle = pThrottle({ limit: 2, interval: 1000 })
const save = throttle(async (data) => data)

if (save.isEnabled) {
  console.log(save.queueSize)
}
save.abort()
save.name

module.exports = { save }
