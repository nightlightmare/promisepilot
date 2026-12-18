import pRetry from 'p-retry'

async function fetchPage(attempt) {
  return { attempt }
}

const api = { users: { get: async (n) => ({ n }) } }

export const a = () => pRetry(fetchPage, { retries: 5 })
export const b = () => pRetry(api.users.get)
export const c = () => pRetry(api.users['get'])
