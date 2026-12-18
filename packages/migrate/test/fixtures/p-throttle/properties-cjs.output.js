const { createLimiter } = require('promisepilot')

const throttle = createLimiter({ rate: { limit: 2, interval: 1000 } })
const save = throttle.wrap(async (data) => data)

// TODO(promisepilot-migrate): isEnabled, queueSize and abort do not exist on a wrapped function: use the limiter's size, pause() or clear()
if (save.isEnabled) {
  // TODO(promisepilot-migrate): isEnabled, queueSize and abort do not exist on a wrapped function: use the limiter's size, pause() or clear()
  console.log(save.queueSize)
}
// TODO(promisepilot-migrate): isEnabled, queueSize and abort do not exist on a wrapped function: use the limiter's size, pause() or clear()
save.abort()
save.name

module.exports = { save }
