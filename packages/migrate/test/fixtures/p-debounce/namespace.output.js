// TODO(promisepilot-migrate): `import * as` is not converted: import the default export by name and run the codemod again
import * as pd from 'p-debounce'

export const debouncedSearch = pd.default(async (query) => [query], 300)
