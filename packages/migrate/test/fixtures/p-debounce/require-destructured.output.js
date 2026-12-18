const { debounceAsync } = require('promisepilot')

const debouncedPing = debounceAsync(async () => fetch('/ping'), 1000)

module.exports = { debouncedPing }
