import pDebounce from 'p-debounce'

export const usesThis = pDebounce(async function (query) {
  return this.search(query)
}, 300)

export const usesArguments = pDebounce(async function (query) {
  return arguments.length + query.length
}, 300)

export const arrowInside = pDebounce(async function (query) {
  return [query].map(() => this.search(query))
}, 300)

export const nestedFunction = pDebounce(async function (query) {
  return [query].map(function () {
    return this
  }, arguments)
}, 300)
