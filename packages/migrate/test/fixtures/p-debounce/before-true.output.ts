import { debounceAsync } from 'promisepilot'

async function refresh(id: string): Promise<string> {
  return id
}

export const leading = debounceAsync(async (id: string) => refresh(id), 1000, { leading: true, trailing: false })

export const quoted = debounceAsync(async (id: string) => refresh(id), 1000, { leading: true, trailing: false })
