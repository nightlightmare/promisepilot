import pLimit from 'p-limit'

let limit = pLimit(2)

export const enqueue = (task) => limit(task)
