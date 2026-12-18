import { createLimiter } from 'promisepilot'

const limit = 5
const interval = 1000
const throttle = createLimiter({ rate: { limit, interval } })

async function search(query: string): Promise<string[]> {
  return [query]
}

export const throttledSearch = throttle.wrap(search)
export const throttledCount = throttle.wrap(async (query: string) => (await search(query)).length)
