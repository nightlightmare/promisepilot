import { retry } from 'promisepilot'

interface User {
  id: string
}

export const a = (id: string) => retry<User>(async () => ({ id }), { retries: 2, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })
