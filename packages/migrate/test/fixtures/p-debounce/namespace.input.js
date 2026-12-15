import * as pd from 'p-debounce'

export const debouncedSearch = pd.default(async (query) => [query], 300)
