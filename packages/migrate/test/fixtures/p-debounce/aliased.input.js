import debounce from 'p-debounce'

export const debouncedSearch = debounce(async (query) => [query], 300)
