import pLimit from 'p-limit'

export function twice(task) {
  {
    const limit = pLimit(1)
    limit(task)
  }
  {
    const limit = pLimit(2)
    limit(task)
  }
}
