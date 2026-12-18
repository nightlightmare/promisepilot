import { retry } from 'promisepilot'

export async function getUser(id) {
  return retry(async () => {
    const response = await fetch(`/users/${id}`)
    if (!response.ok) throw new Error(response.statusText)
    return response.json()
  }, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
}
