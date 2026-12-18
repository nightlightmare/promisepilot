const { createLimiter } = require('promisepilot')

const limit = createLimiter({ concurrency: 2 })

const api = {
  async fetchItem(id) {
    return { id }
  },
}

// TODO(promisepilot-migrate): fn and its arguments are now read when the task starts, not when it is queued: check they do not change in between
exports.load = (ids) => Promise.all(
  Array.from(new Set(ids), (item, index) => limit.run(() => api.fetchItem(item, index)))
)
