import pLimit, { limitFunction } from 'p-limit'

const options = { concurrency: 2 }

const limit = pLimit({ concurrency: 2, rejectOnClear: readFlag() })

export const save = limitFunction(async (id) => id, options)

export const run = (task) => limit(task)

function readFlag() {
  return true
}

const { clearQueue } = limitFunction(async (id) => id, { concurrency: 1 })
export { clearQueue }
