import { createLimiter } from 'promisepilot'

const limit = createLimiter({ concurrency: 2 })

async function fetchItem(id: number, index: number): Promise<string> {
  return `${index}:${id}`
}

export async function both(ids: number[]) {
  const health = limit.run(async () => 'ok')
  const items = await Promise.all(Array.from(ids, (item, index) => limit.run(() => fetchItem(item, index))))
  const doubled = await Promise.all(Array.from(ids, (item) => limit.run(() => (async (id) => id * 2)(item))))
  const named = await Promise.all(Array.from(ids, (item2, index2) => limit.run(() => (async (item, i) => {
    const index = i + 1
    return `${index}:${item}`
  })(item2, index2))))
  return { health: await health, items, doubled, named }
}
