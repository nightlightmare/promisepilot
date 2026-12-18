import pDebounce from 'p-debounce'

const search = async (query: string) => [query]

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const typed = pDebounce<undefined, [string], string[]>(search, 300)

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const getter = pDebounce(search, 300, {
  get before() {
    return true
  },
})
