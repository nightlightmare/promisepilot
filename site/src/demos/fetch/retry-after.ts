// Scenario 2: a 429 with Retry-After; the backoff equals the header.
import { createFetch } from 'promisepilot/fetch'
import { type DemoContext, type Send, ENDPOINT } from './types'

// #region snippet
export function setup({ server, clock, onEvent }: DemoContext): Send {
  // A 429 (or 503) with `Retry-After: 2` is retried after exactly 2 s: the header replaces the
  // backoff (capped by maxDelay, 30 s by default).
  const api = createFetch({ fetch: server, clock, retry: { retries: 3 }, onEvent })
  return (init) => api(ENDPOINT, init)
}
// #endregion snippet
