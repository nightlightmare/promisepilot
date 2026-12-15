import pDebounce from 'p-debounce'

const search = async (query) => [query]
const options = { before: true }
const cond = Math.random() > 0.5

export const converted = pDebounce(async (query) => search(query), 300)

export const factory = pDebounce

export const variable = pDebounce(search, 300, options)

export const unknownOption = pDebounce(search, 300, { maxWait: 1000 })

export const notLiteral = pDebounce(search, 300, { before: cond })

export const getter = pDebounce(search, 300, { get before() { return true } })

export const method = pDebounce(search, 300, { before() {} })

export const computed = pDebounce(search, 300, { ['before']: true })

export const spread = pDebounce(search, 300, { ...options })

export const missingWait = pDebounce(search)

export const spreadArgs = pDebounce(...[search, 300])

export const optionalCall = pDebounce?.(search, 300)

export const promiseRef = pDebounce.promise

export const promiseComputed = pDebounce['promise'](search)

export const promiseOptions = pDebounce.promise(search, options)

export const promiseCond = pDebounce.promise(search, { after: cond })

export const promiseTooMany = pDebounce.promise(search, {}, 1)

export const other = pDebounce.other(search)

export const viaCall = pDebounce.call(null, search, 300)

export { pDebounce }
