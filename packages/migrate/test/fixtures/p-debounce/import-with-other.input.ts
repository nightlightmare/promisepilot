import pDebounce, { type Options } from 'p-debounce'

export const options: Options = {}

export const debounced = pDebounce(async () => 1, 300)
