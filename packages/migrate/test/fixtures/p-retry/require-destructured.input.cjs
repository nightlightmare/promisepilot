const { default: pRetry, makeRetriable, AbortError } = require('p-retry')

exports.load = () =>
  pRetry(async (attempt) => {
    if (attempt > 3) throw new AbortError('too many')
    return attempt
  }, { retries: 5 })

exports.wrapped = makeRetriable(async (id) => id)
