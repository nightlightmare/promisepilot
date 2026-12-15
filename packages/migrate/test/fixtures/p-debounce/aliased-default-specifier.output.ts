import { debounceAsync } from 'promisepilot'

export const debouncedSearch = debounceAsync(async (query: string) => [query], 300)
