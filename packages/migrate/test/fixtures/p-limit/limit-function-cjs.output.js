const { createLimiter } = require('promisepilot')

const save = async (id, body) => {
  await fetch(`/items/${id}`, { method: 'PUT', body })
}

const limitedSave = createLimiter({ concurrency: 1 }).wrap(save)

function cancel() {
  // TODO(promisepilot-migrate): the wrapped function has no clearQueue(): keep the createLimiter in a variable and call its clear()
  limitedSave.clearQueue()
}

module.exports = { limitedSave, cancel }

module.exports.limitedLoad = createLimiter({ concurrency: 2 }).wrap(async (id) => id)
