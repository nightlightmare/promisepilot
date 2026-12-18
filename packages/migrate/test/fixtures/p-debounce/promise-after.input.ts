import pDebounce from 'p-debounce'

async function save(data: string): Promise<string> {
  return data
}

export const queuedSave = pDebounce.promise(save, { after: true })

export const debouncedSave = pDebounce(async (data: string) => save(data), 200)
