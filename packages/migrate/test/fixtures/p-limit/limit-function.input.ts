import { limitFunction } from 'p-limit'

const concurrency = 2

async function save(id: string, body: string): Promise<void> {
  await fetch(`/items/${id}`, { method: 'PUT', body })
}

export const limitedSave = limitFunction(save, { concurrency })

export const limitedFetch = limitFunction(async (url: string) => fetch(url), {
  concurrency: 4,
  rejectOnClear: true,
})
