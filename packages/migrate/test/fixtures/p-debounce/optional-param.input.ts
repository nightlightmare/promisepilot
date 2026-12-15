import pDebounce from 'p-debounce'

export const withOptional = pDebounce(async (query: string, page?: number) => [query, page], 300)

export const withDefault = pDebounce(async (query: string, page = 1) => [query, page], 300)

export const withRest = pDebounce(async (...queries: string[]) => queries, 300)

export const withThis = pDebounce(async function (this: unknown, query: string) {
  return [query]
}, 300)
