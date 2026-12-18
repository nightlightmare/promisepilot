import pRetry from 'p-retry'

interface User {
  id: string
}

export const a = (id: string) => pRetry<User>(async () => ({ id }), { retries: 2 })
