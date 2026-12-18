const { retry, retryable, StopRetry } = require('promisepilot')

exports.load = () =>
  retry(async ({ attempt }) => {
    // TODO(promisepilot-migrate): retry rejects with this StopRetry (p-retry rejected with the error it wrapped): check what catches it
    if (attempt > 3)
      throw new StopRetry('too many')
    return attempt
  }, { retries: 5, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })

exports.wrapped = retryable(async (id) => id, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
