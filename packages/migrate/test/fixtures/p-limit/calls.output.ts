import { createLimiter } from 'promisepilot'

const limit = createLimiter({ concurrency: 3 })

async function fetchUser(id: string): Promise<{ id: string }> {
  return { id }
}

export async function users(ids: string[]) {
  return Promise.all(ids.map((id) => limit.run(() => fetchUser(id))))
}

export const sum = limit.run(() => (async (a: number, b: number) => a + b)(1, 2))

export const first = limit.run(async function () {
  return 1
})

export const counted = limit.run(() => (async function () {
  return arguments.length
})())

export const noArgs = limit.run(async () => 'done')
