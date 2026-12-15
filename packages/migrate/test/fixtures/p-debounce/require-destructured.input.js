const { default: debounce } = require('p-debounce')

const debouncedPing = debounce(async () => fetch('/ping'), 1000)

module.exports = { debouncedPing }
