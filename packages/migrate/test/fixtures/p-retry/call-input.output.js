import { retry } from 'promisepilot'

const makeFetcher = (url) => async () => fetch(url)

// TODO(promisepilot-migrate): the input expression is now evaluated on every attempt: move it into a variable if that matters
export const load = (url) => retry(({ attempt }) => makeFetcher(url)(attempt), { retries: 2, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })

const api = { users: { get: async (n) => ({ n }) } }

// TODO(promisepilot-migrate): the input expression is now evaluated on every attempt: move it into a variable if that matters
export const byKey = (key) => retry(({ attempt }) => api.users[key](attempt), { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
