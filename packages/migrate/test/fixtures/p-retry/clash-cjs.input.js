const pRetry = require('p-retry')

function retry(n) {
  return pRetry(async () => n)
}

module.exports = retry
