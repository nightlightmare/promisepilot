const { retry } = require('promisepilot')

exports.load = () => retry(async ({ attempt }) => attempt, { minDelay: 0, retries: 10, maxDelay: Infinity, jitter: 'none' })
