const { retry, StopRetry } = require('promisepilot')

module.exports = (id) =>
  retry(async () => {
    const response = await fetch(`/users/${id}`)
    // TODO(promisepilot-migrate): retry rejects with this StopRetry (p-retry rejected with the error it wrapped): check what catches it
    if (response.status === 404)
      throw new StopRetry(undefined, { cause: response.statusText })
    return response.json()
  }, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
