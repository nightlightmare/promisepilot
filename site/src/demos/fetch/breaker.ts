// Scenario 4: a circuit breaker around createFetch during an outage.
import { createBreaker } from 'promisepilot/breaker'
import { createFetch } from 'promisepilot/fetch'
import { observeBreaker } from 'promisepilot/observe'
import { type DemoContext, type Send, ENDPOINT } from './types'

// #region snippet
export function setup({ server, clock, onEvent, onState }: DemoContext): Send {
  const api = createFetch({ fetch: server, clock, retry: false })
  // Opens after 5 consecutive failures, rejects at once with BreakerOpenError (its `retryAfter`
  // is the time until a trial) for 5 s, then lets one trial call through (half-open).
  const breaker = observeBreaker(
    createBreaker({ failureThreshold: 5, resetTimeout: 5000, clock }),
    onEvent,
  )
  breaker.subscribe(onState)
  return (init) =>
    breaker.run(async (signal) => {
      const res = await api(ENDPOINT, { ...init, signal })
      // fetch resolves on a 503; the breaker counts only rejections, so throw it.
      if (!res.ok) throw res
      return res
    })
}
// #endregion snippet
