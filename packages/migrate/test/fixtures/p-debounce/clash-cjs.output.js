const { debounceAsync: pilotDebounceAsync2 } = require('promisepilot')

const debounceAsync = (fn) => fn
const pilotDebounceAsync = (fn) => fn

const debouncedSearch = pilotDebounceAsync2(async (query) => [query], 300)

module.exports = { debouncedSearch, debounceAsync, pilotDebounceAsync }
