import { debounceAsync } from 'promisepilot'

async function search(query: string): Promise<string[]> {
  return [query]
}

// TODO(promisepilot-migrate): fn now gets an AbortSignal as an extra last argument: check it has no optional or rest parameter
export const debouncedSearch = debounceAsync(search, 300)

// TODO(promisepilot-migrate): fn now gets an AbortSignal as an extra last argument: check it has no optional or rest parameter
export const debouncedBound = debounceAsync(search.bind(null), 300)
