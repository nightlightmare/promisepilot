import pLimit from 'p-limit'

const limit = pLimit(2)

async function fetchItem(id: number, index: number): Promise<string> {
  return `${index}:${id}`
}

export async function both(ids: number[]) {
  const health = limit(async () => 'ok')
  const items = await limit.map(ids, fetchItem)
  const doubled = await limit.map(ids, async (id) => id * 2)
  const named = await limit.map(ids, async (item, i) => {
    const index = i + 1
    return `${index}:${item}`
  })
  return { health: await health, items, doubled, named }
}
