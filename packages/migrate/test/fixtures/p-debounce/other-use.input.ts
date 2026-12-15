import pDebounce from 'p-debounce'

const search = async (query: string) => [query]

export const typed = pDebounce<undefined, [string], string[]>(search, 300)

export const getter = pDebounce(search, 300, {
  get before() {
    return true
  },
})
