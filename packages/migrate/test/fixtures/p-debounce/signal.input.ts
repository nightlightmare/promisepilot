import pDebounce from 'p-debounce'

const controller = new AbortController()

export const debounced = pDebounce(async (id: string) => id, 100, {
  signal: controller.signal,
})

export const leading = pDebounce(async (id: string) => id, 100, {
  before: true,
  signal: controller.signal,
})
