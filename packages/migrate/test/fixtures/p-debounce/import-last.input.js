import { sleep } from 'promisepilot'

export const debounced = pDebounce(async () => sleep(1), 10)

// Imports are hoisted, so this one still works down here.
import pDebounce from 'p-debounce'
