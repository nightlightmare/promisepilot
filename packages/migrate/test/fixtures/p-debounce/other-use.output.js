import pDebounce from 'p-debounce'

import { debounceAsync } from 'promisepilot'

const search = async (query) => [query]
const options = { before: true }
const cond = Math.random() > 0.5

export const converted = debounceAsync(async (query) => search(query), 300)

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const factory = pDebounce

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const variable = pDebounce(search, 300, options)

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const unknownOption = pDebounce(search, 300, { maxWait: 1000 })

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const notLiteral = pDebounce(search, 300, { before: cond })

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const getter = pDebounce(search, 300, { get before() { return true } })

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const method = pDebounce(search, 300, { before() {} })

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const computed = pDebounce(search, 300, { ['before']: true })

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const spread = pDebounce(search, 300, { ...options })

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const missingWait = pDebounce(search)

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const spreadArgs = pDebounce(...[search, 300])

// TODO(promisepilot-migrate): fn now gets an AbortSignal as an extra last argument: check it has no optional or rest parameter
export const optionalCall = debounceAsync?.(search, 300)

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const promiseRef = pDebounce.promise

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const promiseComputed = pDebounce['promise'](search)

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const promiseOptions = pDebounce.promise(search, options)

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const promiseCond = pDebounce.promise(search, { after: cond })

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const promiseTooMany = pDebounce.promise(search, {}, 1)

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const other = pDebounce.other(search)

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export const viaCall = pDebounce.call(null, search, 300)

// TODO(promisepilot-migrate): this use of p-debounce is not converted: rewrite it with debounceAsync by hand
export { pDebounce }
