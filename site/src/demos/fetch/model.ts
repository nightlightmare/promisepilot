// The fetch demo without the DOM: the scenarios with their server presets, a run that sends
// requests and keeps the log and the summary, and how an event reads in the log. main.ts renders
// it; test/fetch.test.ts drives it with a manual clock.
import type { BreakerState, Clock } from 'promisepilot'
import type { PilotEvent } from 'promisepilot/observe'
import { setup as breaker } from './breaker'
import { setup as hedging } from './hedging'
import { setup as retries } from './retries'
import { setup as retryAfter } from './retry-after'
import {
  createFlakyServer,
  DEFAULT_SETTINGS,
  type FlakyServer,
  type ServerSettings,
} from './server'
import type { DemoContext, Send } from './types'

export interface Scenario {
  id: 'retries' | 'retry-after' | 'hedging' | 'breaker'
  label: string
  /** The module whose snippet region the tab shows. */
  module: string
  setup: (ctx: DemoContext) => Send
  /** Server settings applied when the tab is selected. */
  preset: Partial<ServerSettings>
  /** ms between the requests of "Send 20 requests". */
  spacing: number
}

export const SCENARIOS: readonly Scenario[] = [
  {
    id: 'retries',
    label: 'Retries',
    module: 'retries.ts',
    setup: retries,
    preset: { failureRate: 0.5, failure: 503, slowShare: 0.1, slowLatency: 3000 },
    spacing: 100,
  },
  {
    id: 'retry-after',
    label: 'Retry-After',
    module: 'retry-after.ts',
    setup: retryAfter,
    preset: { failureRate: 0.5, failure: 429, retryAfter: 2 },
    spacing: 100,
  },
  {
    id: 'hedging',
    label: 'Hedging',
    module: 'hedging.ts',
    setup: hedging,
    preset: { slowShare: 0.1, slowLatency: 1000 },
    spacing: 100,
  },
  {
    id: 'breaker',
    label: 'Circuit breaker',
    module: 'breaker.ts',
    setup: breaker,
    preset: { outage: true },
    spacing: 500,
  },
]

/** The most lines the log keeps; older ones are dropped. */
export const LOG_CAP = 200

export interface LogLine {
  /** ms since the run started. */
  at: number
  text: string
  /** For styling and tests: the event type, `state` or `result`. */
  kind: PilotEvent['type'] | 'state' | 'result'
}

export interface Summary {
  succeeded: number
  failed: number
  /** Attempts started, from the events. */
  attempts: number
  /** Requests the server saw. */
  requests: number
  /** Calls sent and not settled yet. */
  pending: number
}

const ms = (value: unknown) => `${Math.round(Number(value))} ms`

/** What an error is called in the log: its name, a `Response`'s status, `retryAfter` if any. */
export function describeError(error: unknown): string {
  if (error instanceof Response) return `HTTP ${error.status}`
  if (error instanceof Error) {
    const after = (error as { retryAfter?: unknown }).retryAfter
    return typeof after === 'number' ? `${error.name}, retryAfter ${ms(after)}` : error.name
  }
  return String(error)
}

/** One event as a log line: operation, source, type, attempt, status, wait, outcome. */
export function describeEvent(e: PilotEvent): string {
  const a = e.attributes
  const head = `#${e.id} ${String(a['promisepilot.source'])} ${e.type}`
  const status = a['http.response.status_code']
  const outcome = String(a['promisepilot.outcome'])
  // What an attempt or a call ended with: the response's status, else the error.
  const result =
    status !== undefined
      ? `HTTP ${status} (${outcome})`
      : e.error === undefined
        ? outcome
        : `${outcome} (${describeError(e.error)})`
  switch (e.type) {
    case 'start': {
      const state = a['promisepilot.breaker.state']
      return state === undefined ? head : `${head}, breaker ${String(state)}`
    }
    case 'wait':
      return `${head} ${String(a['promisepilot.wait.kind'])} ${ms(a['promisepilot.duration_ms'])}`
    case 'attempt':
      return `${head} ${String(a['promisepilot.attempt'])}: ${result} after ${ms(a['promisepilot.duration_ms'])}`
    case 'finish':
      return `${head}: ${result}, ${String(a['promisepilot.attempts'])} attempt(s)`
  }
}

export interface DemoRun {
  readonly server: FlakyServer
  readonly scenario: Scenario
  readonly summary: Summary
  /** Newest first, at most `LOG_CAP` lines. */
  readonly log: readonly LogLine[]
  /** Sends one request; resolves when it settled. */
  send(init?: RequestInit): Promise<void>
  /** Sends `count` requests, `scenario.spacing` ms apart; resolves when all settled. */
  sendMany(count: number): Promise<void>
}

/**
 * A run of `scenario` against `server` on `clock`: sends requests, logs every event and keeps the
 * summary. `onChange` runs after each change of the log or the summary.
 */
export function createRun(opts: {
  scenario: Scenario
  server: FlakyServer
  clock: Clock
  onChange?: () => void
}): DemoRun {
  const { scenario, server, clock, onChange } = opts
  const started = clock.now()
  const log: LogLine[] = []
  const summary: Summary = { succeeded: 0, failed: 0, attempts: 0, requests: 0, pending: 0 }
  const write = (kind: LogLine['kind'], text: string) => {
    log.unshift({ at: clock.now() - started, kind, text })
    if (log.length > LOG_CAP) log.length = LOG_CAP
    summary.requests = server.seen
    onChange?.()
  }
  const send = scenario.setup({
    server: server.fetch,
    clock,
    onEvent(e) {
      if (e.type === 'attempt') summary.attempts++
      write(e.type, describeEvent(e))
    },
    onState: (state: BreakerState) => write('state', `breaker → ${state}`),
  })
  let calls = 0
  const one = async (init?: RequestInit) => {
    const n = ++calls
    summary.pending++
    let ok = false
    let text: string
    try {
      const res = await send(init)
      ok = res.ok
      text = `call ${n}: HTTP ${res.status}`
    } catch (error) {
      text = `call ${n} failed: ${describeError(error)}`
    }
    summary.pending--
    if (ok) summary.succeeded++
    else summary.failed++
    write('result', text)
  }
  return {
    server,
    scenario,
    summary,
    log,
    send: one,
    sendMany: (count) =>
      Promise.all(
        Array.from(
          { length: count },
          (_, i) =>
            new Promise<void>((resolve) => {
              clock.setTimeout(() => void one().then(resolve), i * scenario.spacing)
            }),
        ),
      ).then(() => {}),
  }
}

/** A server with `scenario`'s preset over the defaults. */
export const presetSettings = (scenario: Scenario): ServerSettings => ({
  ...DEFAULT_SETTINGS,
  ...scenario.preset,
})

export { createFlakyServer }
