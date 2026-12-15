import pDebounce from 'p-debounce'

export const nested = pDebounce(async function (query) {
  const inner = function () {
    return this
  }
  const counter = {
    method() {
      return arguments.length
    },
  }
  return [query, inner, counter]
}, 300)

export const arrow = pDebounce(async ([first], { second }) => [first, second], 300)
