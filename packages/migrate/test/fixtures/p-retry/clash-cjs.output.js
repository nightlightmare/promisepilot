const { retry: pilotRetry } = require('promisepilot')

function retry(n) {
  return pilotRetry(async () => n, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
}

module.exports = retry
