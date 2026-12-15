// TODO(promisepilot-migrate): a type from the source package is kept: use promisepilot's types instead
import { type Options } from 'p-retry'

import { retry } from 'promisepilot'

const options: Options = { retries: 2 }

// TODO(promisepilot-migrate): options passed through as is: rename minTimeout/maxTimeout/randomize/maxRetryTime and write out p-retry's defaults
export const a = () => retry(async () => 1, options)
