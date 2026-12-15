import pDebounce from 'p-debounce'

import { debounceAsync } from 'promisepilot'

async function save(data: string): Promise<string> {
  return data
}

// TODO(promisepilot-migrate): pDebounce.promise with `after: true` has no promisepilot equivalent: kept as is
export const queuedSave = pDebounce.promise(save, { after: true })

export const debouncedSave = debounceAsync(async (data: string) => save(data), 200)
