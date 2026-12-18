import { createLimiter } from 'promisepilot'

const limit = createLimiter({ concurrency: 3 })

export async function run(tasks: (() => Promise<number>)[]) {
  return Promise.all(tasks.map((task) => limit.run(() => task())))
}

export function cancel() {
  limit.clear()
}
