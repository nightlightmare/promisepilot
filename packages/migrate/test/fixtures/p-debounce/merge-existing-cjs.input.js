const { retry } = require('promisepilot')
const pDebounce = require('p-debounce')

const load = (id) => retry(async () => id)

const debouncedLoad = pDebounce(async (id) => load(id), 300)

module.exports = { debouncedLoad }
