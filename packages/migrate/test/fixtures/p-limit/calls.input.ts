import pLimit from 'p-limit'

const limit = pLimit(3)

async function fetchUser(id: string): Promise<{ id: string }> {
  return { id }
}

export async function users(ids: string[]) {
  return Promise.all(ids.map((id) => limit(fetchUser, id)))
}

export const sum = limit(async (a: number, b: number) => a + b, 1, 2)

export const first = limit(async function () {
  return 1
})

export const counted = limit(async function () {
  return arguments.length
})

export const noArgs = limit(async () => 'done')
