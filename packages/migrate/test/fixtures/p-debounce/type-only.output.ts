// TODO(promisepilot-migrate): a type from the source package is kept: use promisepilot's types instead
import type { Options } from 'p-debounce'
// TODO(promisepilot-migrate): a type from the source package is kept: use promisepilot's types instead
import pDebounce, { type PromiseOptions } from 'p-debounce'

import { debounceAsync } from 'promisepilot'

export const options: Options = { before: true }
export const promiseOptions: PromiseOptions = { after: false }

// TODO(promisepilot-migrate): a type from the source package is kept: use promisepilot's types instead
export type Debounced = ReturnType<typeof pDebounce>

export const debouncedSearch = debounceAsync(async (query: string) => [query], 300)
