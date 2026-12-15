const { debounceAsync } = require('promisepilot')

const load = async (id) => ({ id })

const debouncedLoad = debounceAsync(async (id) => load(id), 100)

module.exports = { debouncedLoad }
