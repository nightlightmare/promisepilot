import { retry } from 'promisepilot'

async function fetchPage(attempt) {
  return { attempt }
}

const api = { users: { get: async (n) => ({ n }) } }

export const a = () => retry(({ attempt }) => fetchPage(attempt), { retries: 5, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
export const b = () => retry(({ attempt }) => api.users.get(attempt), { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
export const c = () => retry(({ attempt }) => api.users['get'](attempt), { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
