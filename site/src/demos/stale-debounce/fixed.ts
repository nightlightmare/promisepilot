// Right side of the demo: the same search with promisepilot. `debounceAsync`, or `latest` behind
// the same timer as the left side.
import { AbortError, debounceAsync, latest } from 'promisepilot'
import { debounce, type Side } from './naive'

// #region snippet
// debounceAsync: a newer invocation aborts the one still running, and every caller of a burst
// gets the result of its last call, so an older response never reaches render().
export function debouncedSearch({ search, render, clock }: Side) {
  const debounced = debounceAsync(search, 300, { clock })
  return async (query: string) => render(await debounced(query))
}

// latest() behind the same timer: each call aborts the previous request, whose promise rejects
// with AbortError, so only the latest request can render.
export function latestSearch({ search, render, clock }: Side) {
  const run = latest(search)
  return debounce(
    async (query: string) => {
      try {
        render(await run(query))
      } catch (err) {
        if (!(err instanceof AbortError)) throw err
      }
    },
    300,
    clock,
  )
}
// #endregion snippet
