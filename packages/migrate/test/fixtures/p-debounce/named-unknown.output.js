import { pDebounceFn } from 'p-debounce'

import { debounceAsync } from 'promisepilot'

export const debounced = debounceAsync(async () => 1, 300)
// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const other = pDebounceFn(async () => 1, 300)
