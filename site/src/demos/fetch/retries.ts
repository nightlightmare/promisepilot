// Scenario 1: retries on 503s and network errors, a timeout per attempt.
import { createFetch } from 'promisepilot/fetch'
import { type DemoContext, type Send, ENDPOINT } from './types'

// #region snippet
export function setup({ server, clock, onEvent }: DemoContext): Send {
  // Up to 3 retries with exponential backoff and full jitter, on 503 (and the other retryable
  // statuses), on network errors (TypeError) and on attempts slower than 2 s. POST is sent once.
  const api = createFetch({ fetch: server, clock, retry: { retries: 3 }, timeout: 2000, onEvent })
  return (init) => api(ENDPOINT, init)
}
// #endregion snippet
