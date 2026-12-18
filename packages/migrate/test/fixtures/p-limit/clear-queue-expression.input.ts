import pLimit from 'p-limit'

const strict = process.env.STRICT === '1'
const limit = pLimit({ concurrency: 2, rejectOnClear: strict })

export const enqueue = (task: () => Promise<void>) => limit(task)

export function cancel() {
  limit.clearQueue()
}
