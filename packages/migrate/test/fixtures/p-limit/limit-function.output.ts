import { createLimiter } from 'promisepilot'

const concurrency = 2

async function save(id: string, body: string): Promise<void> {
  await fetch(`/items/${id}`, { method: 'PUT', body })
}

export const limitedSave = createLimiter({ concurrency }).wrap(save)

export const limitedFetch = createLimiter({ concurrency: 4 }).wrap(async (url: string) => fetch(url))
