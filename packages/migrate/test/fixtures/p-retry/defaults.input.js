import pRetry from 'p-retry'

export async function getUser(id) {
  return pRetry(async () => {
    const response = await fetch(`/users/${id}`)
    if (!response.ok) throw new Error(response.statusText)
    return response.json()
  })
}
