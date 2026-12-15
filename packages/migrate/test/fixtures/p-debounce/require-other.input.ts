import pDebounce = require('p-debounce')

export const debounced = pDebounce.default(async () => 1, 300)
import fs = require('node:fs')

export const exists = fs.existsSync
