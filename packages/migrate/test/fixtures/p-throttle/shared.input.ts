import pThrottle from 'p-throttle'

const limit = 5
const interval = 1000
const throttle = pThrottle({ limit, interval })

async function search(query: string): Promise<string[]> {
  return [query]
}

export const throttledSearch = throttle(search)
export const throttledCount = throttle(async (query: string) => (await search(query)).length)
