import { debounceAsync } from 'promisepilot'

const refresh = async (id) => id

export const trailing = debounceAsync(async (id) => refresh(id), 1000)

export const empty = debounceAsync(async (id) => refresh(id), 1000)
