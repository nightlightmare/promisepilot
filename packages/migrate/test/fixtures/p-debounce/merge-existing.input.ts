import { retry, debounceAsync as debounce } from 'promisepilot'
import pDebounce from 'p-debounce'

const load = (id: string) => retry(async () => id)

export const debouncedLoad = pDebounce(async (id: string) => load(id), 300)

export const sharedLoad = pDebounce.promise(async () => load('all'))

export const plain = debounce(async (id: string) => id, 10)
