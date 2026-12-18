import pDebounce from 'p-debounce'

async function loadConfig(name: string): Promise<{ name: string }> {
  return { name }
}

export const sharedLoad = pDebounce.promise(loadConfig)
