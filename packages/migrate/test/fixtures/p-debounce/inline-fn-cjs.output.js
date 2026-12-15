'use strict'

const { debounceAsync } = require('promisepilot')

const save = async (id, body) => {
  await fetch(`/items/${id}`, { method: 'PUT', body })
}

const debouncedSave = debounceAsync(async (id, body) => save(id, body), 500)

module.exports = { debouncedSave }
