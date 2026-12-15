import { debounceAsync } from 'promisepilot'

export const nested = debounceAsync(async function (query) {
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

export const arrow = debounceAsync(async ([first], { second }) => [first, second], 300)
