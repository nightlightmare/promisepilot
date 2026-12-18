import pLimit from 'p-limit'

const limit = pLimit(2)

async function fetchUser(id: string): Promise<string> {
  return id
}

export async function load(ids: Promise<string>) {
  return limit(fetchUser, await ids)
}

export const inline = async (id: Promise<string>) => pLimit(1)(fetchUser, await id)

const nested = pLimit(1)

export const later = nested(async () => {
  const value = await Promise.resolve(1)
  return value
})
