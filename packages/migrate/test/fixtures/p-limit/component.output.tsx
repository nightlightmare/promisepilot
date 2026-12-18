import { createLimiter } from 'promisepilot'

const limit = createLimiter({ concurrency: 2 })

async function load(id: string): Promise<string> {
  const response = await fetch(`/items/${id}`)
  return response.text()
}

export function Items({ ids, onItems }: { ids: string[]; onItems: (items: string[]) => void }) {
  return <button onClick={() => void Promise.all(Array.from(ids, (item) => limit.run(() => load(item)))).then(onItems)}>load</button>
}
