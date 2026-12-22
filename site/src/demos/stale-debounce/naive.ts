// Left side of the demo: a debounce that only delays calls (docs/design/promo.md Q18). The page
// shows the snippet region below in full; it claims nothing about any named library.
import type { Clock } from 'promisepilot'
import type { Results, Search } from './api'

/** What a side of the demo gets: the search API, where to render results, and the page's clock. */
export interface Side {
  search: Search
  render: (results: Results) => void
  clock: Clock
}

// #region snippet
// A debounce that only delays calls: it knows nothing about the promise fn returns.
export function debounce<A extends unknown[]>(
  fn: (...args: A) => unknown,
  wait: number,
  clock: Clock,
) {
  let timer: unknown
  return (...args: A): void => {
    clock.clearTimeout(timer)
    timer = clock.setTimeout(() => fn(...args), wait)
  }
}

// Every response is rendered when it arrives, whichever request it answers.
export const naiveSearch = ({ search, render, clock }: Side) =>
  debounce(async (query: string) => render(await search(query)), 300, clock)
// #endregion snippet
