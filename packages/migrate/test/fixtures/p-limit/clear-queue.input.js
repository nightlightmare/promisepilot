import pLimit from 'p-limit'

const limit = pLimit(1)

export const enqueue = (task) => limit(task)

export function cancel() {
  limit.clearQueue()
}
