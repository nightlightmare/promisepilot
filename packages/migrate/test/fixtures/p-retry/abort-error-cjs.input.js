const pRetry = require('p-retry')
const { AbortError } = require('p-retry')

module.exports = (id) =>
  pRetry(async () => {
    const response = await fetch(`/users/${id}`)
    if (response.status === 404) throw new AbortError(response.statusText)
    return response.json()
  })
