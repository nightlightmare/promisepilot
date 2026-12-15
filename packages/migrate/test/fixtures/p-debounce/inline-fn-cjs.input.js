'use strict'

const pDebounce = require('p-debounce')

const save = async (id, body) => {
  await fetch(`/items/${id}`, { method: 'PUT', body })
}

const debouncedSave = pDebounce(async (id, body) => save(id, body), 500)

module.exports = { debouncedSave }
