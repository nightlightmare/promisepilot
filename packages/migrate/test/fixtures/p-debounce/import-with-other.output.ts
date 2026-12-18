// TODO(promisepilot-migrate): a type from the source package is kept: use promisepilot's types instead
import { type Options } from 'p-debounce'

import { debounceAsync } from 'promisepilot'

export const options: Options = {}

export const debounced = debounceAsync(async () => 1, 300)
