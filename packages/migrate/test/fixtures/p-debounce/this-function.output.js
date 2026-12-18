import { debounceAsync } from 'promisepilot'

// TODO(promisepilot-migrate): fn now gets an AbortSignal as an extra last argument: check it has no optional or rest parameter
export const usesThis = debounceAsync(async function (query) {
  return this.search(query)
}, 300)

// TODO(promisepilot-migrate): fn now gets an AbortSignal as an extra last argument: check it has no optional or rest parameter
export const usesArguments = debounceAsync(async function (query) {
  return arguments.length + query.length
}, 300)

// TODO(promisepilot-migrate): fn now gets an AbortSignal as an extra last argument: check it has no optional or rest parameter
export const arrowInside = debounceAsync(async function (query) {
  return [query].map(() => this.search(query))
}, 300)

// TODO(promisepilot-migrate): fn now gets an AbortSignal as an extra last argument: check it has no optional or rest parameter
export const nestedFunction = debounceAsync(async function (query) {
  return [query].map(function () {
    return this
  }, arguments)
}, 300)
