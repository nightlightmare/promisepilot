const pRetry = require('p-retry').default

exports.load = () => pRetry(async (attempt) => attempt, { minTimeout: 0 })
