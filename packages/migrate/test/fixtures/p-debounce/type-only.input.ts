import type { Options } from 'p-debounce'
import pDebounce, { type PromiseOptions } from 'p-debounce'

export const options: Options = { before: true }
export const promiseOptions: PromiseOptions = { after: false }

export type Debounced = ReturnType<typeof pDebounce>

export const debouncedSearch = pDebounce(async (query: string) => [query], 300)
