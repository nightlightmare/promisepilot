import pRetry, { AbortError } from 'p-retry'

export async function getUser(id) {
  try {
    return await pRetry(async () => {
      const response = await fetch(`/users/${id}`)
      if (response.status === 404) throw new AbortError('not found')
      if (response.status === 403) throw new AbortError(`forbidden: ${id}`)
      if (response.status === 400) throw new AbortError(new Error(response.statusText))
      if (!response.ok) throw new AbortError()
      return response.json()
    })
  } catch (error) {
    if (error instanceof AbortError) return undefined
    throw error
  }
}
