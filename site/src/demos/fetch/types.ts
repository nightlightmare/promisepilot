// What every scenario of the fetch demo gets and returns. Each scenario module sets up promisepilot
// around the flaky server in its `// #region snippet` region, which the page shows verbatim (Q22).
import type { BreakerState, Clock } from 'promisepilot'
import type { PilotEvent } from 'promisepilot/observe'

export interface DemoContext {
  /** The flaky server's `fetch` (server.ts). */
  server: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  /** The page's clock: real time, slowed down by the speed selector; a manual clock in tests. */
  clock: Clock
  /** Writes an event to the log. */
  onEvent: (event: PilotEvent) => void
  /** Writes a breaker state change to the log. */
  onState: (state: BreakerState) => void
}

/** Sends one request the way the scenario does; resolves with the response or rejects. */
export type Send = (init?: RequestInit) => Promise<Response>

/** The URL every scenario requests; the server answers it in the page. */
export const ENDPOINT = 'https://api.example.test/users/42'
