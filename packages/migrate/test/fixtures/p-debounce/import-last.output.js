import { sleep, debounceAsync } from 'promisepilot'

export const debounced = debounceAsync(async () => sleep(1), 10)
