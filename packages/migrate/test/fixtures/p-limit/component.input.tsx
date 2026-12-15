import pLimit from 'p-limit'
import { useEffect, useState } from 'react'

const limit = pLimit(2)

async function load(id: string): Promise<string> {
  const response = await fetch(`/items/${id}`)
  return response.text()
}

export function Items({ ids }: { ids: string[] }) {
  const [items, setItems] = useState<string[]>([])
  useEffect(() => {
    void limit.map(ids, load).then(setItems)
  }, [ids])
  return <ul>{items.map((item) => <li key={item}>{item}</li>)}</ul>
}
