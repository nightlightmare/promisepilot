const pDebounce = require('p-debounce'),
  wait = 300

const { default: debounce, promise } = require('p-debounce')

const debounced = pDebounce(async () => 1, wait)
const debounced2 = debounce(async () => 2, wait)

module.exports = { debounced, debounced2, promise }
