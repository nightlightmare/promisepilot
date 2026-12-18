const pDebounce = require('p-debounce')

const refresh = async (id) => id

const leading = pDebounce(async (id) => refresh(id), 1000, {
  before: true,
})

module.exports = { leading }
