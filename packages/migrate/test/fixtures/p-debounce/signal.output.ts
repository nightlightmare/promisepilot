import { debounceAsync } from 'promisepilot'

const controller = new AbortController()

// TODO(promisepilot-migrate): the signal option was dropped: call the debounced function's cancel() when it aborts
export const debounced = debounceAsync(async (id: string) => id, 100)

// TODO(promisepilot-migrate): the signal option was dropped: call the debounced function's cancel() when it aborts
export const leading = debounceAsync(async (id: string) => id, 100, { leading: true, trailing: false })
