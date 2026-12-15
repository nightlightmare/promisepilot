import pDebounce from 'p-debounce'

interface Query {
  text: string
  page: number
}

async function search({ text, page }: Query): Promise<string[]> {
  return [`${text}:${page}`]
}

export const debouncedSearch = pDebounce(async function ({ text, page }: Query) {
  return search({ text, page })
}, 250)

export const debouncedSave = pDebounce(async (id: string, body: string) => {
  await fetch(`/items/${id}`, { method: 'PUT', body })
}, 1000)
