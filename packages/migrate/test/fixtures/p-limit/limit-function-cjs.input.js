const { limitFunction } = require('p-limit')

const save = async (id, body) => {
  await fetch(`/items/${id}`, { method: 'PUT', body })
}

const limitedSave = limitFunction(save, { concurrency: 1 })

function cancel() {
  limitedSave.clearQueue()
}

module.exports = { limitedSave, cancel }

module.exports.limitedLoad = limitFunction(async (id) => id, { concurrency: 2 })
