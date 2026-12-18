const { debounceAsync } = require('promisepilot')

const refresh = async (id) => id

const leading = debounceAsync(async (id) => refresh(id), 1000, { leading: true, trailing: false })

module.exports = { leading }
