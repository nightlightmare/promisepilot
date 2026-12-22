// Scenario 3: hedged requests on a slow tail, composed around createFetch.
import { hedged } from 'promisepilot/hedge'
import { createFetch } from 'promisepilot/fetch'
import { type DemoContext, type Send, ENDPOINT } from './types'

// #region snippet
export function setup({ server, clock, onEvent }: DemoContext): Send {
  // Every request below is one fetch operation in the log: a hedge is a second operation, and the
  // loser ends "aborted" when the other one wins.
  const api = createFetch({ fetch: server, clock, retry: false, onEvent })
  // A second request once the first is slower than the p95 of recent calls (50 ms until 20 calls
  // are recorded). Only for idempotent requests.
  const get = hedged((signal: AbortSignal) => api(ENDPOINT, { signal }), {
    delay: { percentile: 95, initial: 50 },
    clock,
  })
  return () => get()
}
// #endregion snippet
