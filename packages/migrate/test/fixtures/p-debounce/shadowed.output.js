import { debounceAsync } from 'promisepilot'

export const debouncedSearch = debounceAsync(async (query) => [query], 300)

export function wrap(pDebounce) {
  return pDebounce(async (query) => [query], 300)
}

export function local() {
  const pDebounce = (fn, wait) => (wait ? fn : fn)
  return pDebounce(async () => 1, 300)
}

export const labels = { pDebounce: 1 }
