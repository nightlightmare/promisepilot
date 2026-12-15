import pDebounce from 'p-debounce'

async function search(query: string): Promise<string[]> {
  return [query]
}

export const debouncedSearch = pDebounce(search, 300)

export const debouncedBound = pDebounce(search.bind(null), 300)
