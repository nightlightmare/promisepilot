import pDebounce from 'p-debounce'

async function refresh(id: string): Promise<string> {
  return id
}

export const leading = pDebounce(async (id: string) => refresh(id), 1000, { before: true })

export const quoted = pDebounce(async (id: string) => refresh(id), 1000, { 'before': true })
