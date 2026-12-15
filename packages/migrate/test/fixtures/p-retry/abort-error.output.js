import { retry, StopRetry } from 'promisepilot'

export async function getUser(id) {
  try {
    return await retry(async () => {
      const response = await fetch(`/users/${id}`)
      // TODO(promisepilot-migrate): retry rejects with this StopRetry (p-retry rejected with the error it wrapped): check what catches it
      if (response.status === 404)
        throw new StopRetry('not found')
      // TODO(promisepilot-migrate): retry rejects with this StopRetry (p-retry rejected with the error it wrapped): check what catches it
      if (response.status === 403)
        throw new StopRetry(`forbidden: ${id}`)
      // TODO(promisepilot-migrate): retry rejects with this StopRetry (p-retry rejected with the error it wrapped): check what catches it
      if (response.status === 400)
        throw new StopRetry(undefined, { cause: new Error(response.statusText) })
      // TODO(promisepilot-migrate): retry rejects with this StopRetry (p-retry rejected with the error it wrapped): check what catches it
      if (!response.ok)
        throw new StopRetry()
      return response.json()
    }, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
  } catch (error) {
    if (error instanceof StopRetry) return undefined
    throw error
  }
}
