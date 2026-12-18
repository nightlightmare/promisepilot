import pLimit from 'p-limit'

let limit = pLimit(2)

export function reset(n) {
  limit = pLimit(n)
}

export const enqueue = (task) => limit(task)
