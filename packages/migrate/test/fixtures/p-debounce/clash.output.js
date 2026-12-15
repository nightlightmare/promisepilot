import { debounceAsync as pilotDebounceAsync } from 'promisepilot'

// A local helper that happens to share promisepilot's name.
function debounceAsync(fn) {
  return fn
}

export const mine = debounceAsync(async () => 1)

export const debouncedSearch = pilotDebounceAsync(async (query) => [query], 300)
