import { retry } from 'promisepilot'

const base = { retries: 3 }

// TODO(promisepilot-migrate): options passed through as is: rename minTimeout/maxTimeout/randomize/maxRetryTime and write out p-retry's defaults
export const a = (options) => retry(async () => 1, options)

// TODO(promisepilot-migrate): options passed through as is: rename minTimeout/maxTimeout/randomize/maxRetryTime and write out p-retry's defaults
export const b = () => retry(async () => 2, { ...base, minTimeout: 50 })

// TODO(promisepilot-migrate): options passed through as is: rename minTimeout/maxTimeout/randomize/maxRetryTime and write out p-retry's defaults
export const c = () => retry(async () => 3, { forever: true })
