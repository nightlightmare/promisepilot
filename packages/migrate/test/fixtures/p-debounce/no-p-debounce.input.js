import { debounceAsync } from 'promisepilot'

export const debouncedSearch = debounceAsync(async (query) => [query], 300)
