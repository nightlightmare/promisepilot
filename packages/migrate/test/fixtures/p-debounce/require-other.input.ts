import pDebounce = require('p-debounce')

export const debounced = pDebounce.default(async () => 1, 300)
