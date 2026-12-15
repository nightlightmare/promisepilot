import { debounceAsync } from 'promisepilot'

// TODO(promisepilot-migrate): fn now gets an AbortSignal as an extra last argument: check it has no optional or rest parameter
export const withOptional = debounceAsync(async (query: string, page?: number) => [query, page], 300)

// TODO(promisepilot-migrate): fn now gets an AbortSignal as an extra last argument: check it has no optional or rest parameter
export const withDefault = debounceAsync(async (query: string, page = 1) => [query, page], 300)

// TODO(promisepilot-migrate): fn now gets an AbortSignal as an extra last argument: check it has no optional or rest parameter
export const withRest = debounceAsync(async (...queries: string[]) => queries, 300)

// TODO(promisepilot-migrate): fn now gets an AbortSignal as an extra last argument: check it has no optional or rest parameter
export const withThis = debounceAsync(async function (this: unknown, query: string) {
  return [query]
}, 300)
