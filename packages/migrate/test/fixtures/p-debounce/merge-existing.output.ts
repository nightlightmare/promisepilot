import { retry, debounceAsync as debounce, dedupe } from 'promisepilot'

const load = (id: string) => retry(async () => id)

export const debouncedLoad = debounce(async (id: string) => load(id), 300)

export const sharedLoad = dedupe(async () => load('all'), { key: () => '' })

export const plain = debounce(async (id: string) => id, 10)
