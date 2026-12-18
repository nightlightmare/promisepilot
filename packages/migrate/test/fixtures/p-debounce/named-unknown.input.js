import pDebounce, { pDebounceFn } from 'p-debounce'

export const debounced = pDebounce(async () => 1, 300)
export const other = pDebounceFn(async () => 1, 300)
