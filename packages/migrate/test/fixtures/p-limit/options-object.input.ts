import pLimit from 'p-limit'

const limit = pLimit({ concurrency: 3, rejectOnClear: true })

export async function run(tasks: (() => Promise<number>)[]) {
  return Promise.all(tasks.map((task) => limit(task)))
}

export function cancel() {
  limit.clearQueue()
}
