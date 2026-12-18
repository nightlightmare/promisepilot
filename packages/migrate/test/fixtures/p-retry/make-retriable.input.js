import { makeRetriable } from 'p-retry'

async function fetchUser(id) {
  return { id }
}

export const getUser = makeRetriable(fetchUser, { retries: 2 })

export const getPost = makeRetriable(async (id) => ({ id }))
