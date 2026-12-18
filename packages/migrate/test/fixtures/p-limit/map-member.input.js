const pLimit = require('p-limit')

const limit = pLimit(2)

const api = {
  async fetchItem(id) {
    return { id }
  },
}

exports.load = (ids) => limit.map(new Set(ids), api.fetchItem)
