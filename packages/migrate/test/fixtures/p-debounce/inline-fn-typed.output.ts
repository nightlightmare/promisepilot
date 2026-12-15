import { debounceAsync } from 'promisepilot'

interface Query {
  text: string
  page: number
}

async function search({ text, page }: Query): Promise<string[]> {
  return [`${text}:${page}`]
}

export const debouncedSearch = debounceAsync(async function ({ text, page }: Query) {
  return search({ text, page })
}, 250)

export const debouncedSave = debounceAsync(async (id: string, body: string) => {
  await fetch(`/items/${id}`, { method: 'PUT', body })
}, 1000)
