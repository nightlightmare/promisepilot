import pLimit, { limitFunction } from 'p-limit'

const options = { concurrency: 2 }

// TODO(promisepilot-migrate): this use of p-limit is not converted: rewrite it with createLimiter by hand
const limit = pLimit({ concurrency: 2, rejectOnClear: readFlag() })

// TODO(promisepilot-migrate): this use of p-limit is not converted: rewrite it with createLimiter by hand
export const save = limitFunction(async (id) => id, options)

export const run = (task) => limit(task)

function readFlag() {
  return true
}

// TODO(promisepilot-migrate): this use of p-limit is not converted: rewrite it with createLimiter by hand
const { clearQueue } = limitFunction(async (id) => id, { concurrency: 1 })
export { clearQueue }
