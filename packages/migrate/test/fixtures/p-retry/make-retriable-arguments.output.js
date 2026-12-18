const { retryable } = require('promisepilot')

exports.sum = retryable(async function () {
  return [...arguments].reduce((a, b) => a + b, 0)
}, { retries: 1, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
