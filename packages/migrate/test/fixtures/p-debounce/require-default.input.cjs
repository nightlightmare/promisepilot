const pDebounce = require('p-debounce').default

const load = async (id) => ({ id })

const debouncedLoad = pDebounce(async (id) => load(id), 100)

module.exports = { debouncedLoad }
