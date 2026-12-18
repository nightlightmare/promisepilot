const { makeRetriable } = require('p-retry')

exports.sum = makeRetriable(async function () {
  return [...arguments].reduce((a, b) => a + b, 0)
}, { retries: 1 })
