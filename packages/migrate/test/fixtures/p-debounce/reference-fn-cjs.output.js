const { debounceAsync } = require('promisepilot')
const { search } = require('./search')

// TODO(promisepilot-migrate): fn now gets an AbortSignal as an extra last argument: check it has no optional or rest parameter
exports.debouncedSearch = debounceAsync(search, 300)
