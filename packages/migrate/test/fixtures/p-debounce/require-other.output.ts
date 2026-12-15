// TODO(promisepilot-migrate): this require() is not converted: use a top-level `const x = require(…)` or destructure it
import pDebounce = require('p-debounce')

export const debounced = pDebounce.default(async () => 1, 300)
import fs = require('node:fs')

export const exists = fs.existsSync
