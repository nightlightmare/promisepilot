import pLimit from 'p-limit'

const limit = pLimit(2)

async function load(id: string): Promise<string> {
  const response = await fetch(`/items/${id}`)
  return response.text()
}

export function Items({ ids, onItems }: { ids: string[]; onItems: (items: string[]) => void }) {
  return <button onClick={() => void limit.map(ids, load).then(onItems)}>load</button>
}
