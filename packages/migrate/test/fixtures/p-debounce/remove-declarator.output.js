const wait = 300

const { debounceAsync } = require('promisepilot')

const { promise } = require('p-debounce')

const debounced = debounceAsync(async () => 1, wait)
const debounced2 = debounceAsync(async () => 2, wait)

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
module.exports = { debounced, debounced2, promise }
