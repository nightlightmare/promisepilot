import { default as pd } from 'p-debounce'

export const debouncedSearch = pd(async (query: string) => [query], 300)
