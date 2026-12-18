import { retryable } from 'promisepilot'

async function fetchUser(id) {
  return { id }
}

export const getUser = retryable(fetchUser, { retries: 2, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })

export const getPost = retryable(async (id) => ({ id }), { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
