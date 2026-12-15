const pDebounce = require('p-debounce')
const { search } = require('./search')

exports.debouncedSearch = pDebounce(search, 300)
