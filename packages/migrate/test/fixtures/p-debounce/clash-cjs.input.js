const pDebounce = require('p-debounce')

const debounceAsync = (fn) => fn
const pilotDebounceAsync = (fn) => fn

const debouncedSearch = pDebounce(async (query) => [query], 300)

module.exports = { debouncedSearch, debounceAsync, pilotDebounceAsync }
