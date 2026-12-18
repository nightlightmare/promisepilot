const { retry, debounceAsync } = require('promisepilot')

const load = (id) => retry(async () => id)

const debouncedLoad = debounceAsync(async (id) => load(id), 300)

module.exports = { debouncedLoad }
