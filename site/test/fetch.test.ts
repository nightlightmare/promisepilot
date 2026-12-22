import { BreakerOpenError, type BreakerState } from 'promisepilot'
import type { PilotEvent } from 'promisepilot/observe'
import { RetryError } from 'promisepilot/fetch'
import { createManualClock, type ManualClock } from 'promisepilot/testing'
import { describe, expect, it } from 'vitest'
import { setup as breaker } from '../src/demos/fetch/breaker'
import { setup as hedging } from '../src/demos/fetch/hedging'
import {
  createRun,
  describeError,
  describeEvent,
  LOG_CAP,
  presetSettings,
  SCENARIOS,
} from '../src/demos/fetch/model'
import { setup as retries } from '../src/demos/fetch/retries'
import { setup as retryAfter } from '../src/demos/fetch/retry-after'
import {
  createFlakyServer,
  type ServerRequest,
  type ServerSettings,
} from '../src/demos/fetch/server'
import type { DemoContext, Send } from '../src/demos/fetch/types'

/** A scenario over a fresh server on a manual clock, recording events and server requests. */
function harness(make: (ctx: DemoContext) => Send, settings: Partial<ServerSettings>, seed = 1) {
  const clock = createManualClock()
  const events: PilotEvent[] = []
  const states: BreakerState[] = []
  const requests: ServerRequest[] = []
  const server = createFlakyServer({ clock, seed, settings, onRequest: (r) => requests.push(r) })
  const send = make({
    server: server.fetch,
    clock,
    onEvent: (e) => events.push(e),
    onState: (s) => states.push(s),
  })
  return { clock, events, states, requests, server, send }
}

const of = (events: PilotEvent[], type: PilotEvent['type']) => events.filter((e) => e.type === type)

/** Settles `promise` while running every timer of `clock`. */
async function settle<T>(clock: ManualClock, promise: Promise<T>) {
  const result = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  )
  await clock.runAll()
  return result
}

/** When five requests in a row are answered by a server with `seed`. */
async function answerTimes(seed: number) {
  const { clock, server } = harness(() => () => Promise.reject(new Error('unused')), {}, seed)
  const times: number[] = []
  for (let i = 0; i < 5; i++) {
    const res = server.fetch('https://x.test/')
    // oxlint-disable-next-line no-await-in-loop
    await clock.runAll()
    // oxlint-disable-next-line no-await-in-loop
    expect((await res).status).toBe(200)
    times.push(clock.now())
  }
  return times
}

describe('the flaky server', () => {
  it('answers 200 after a latency, deterministically for a seed', async () => {
    expect(await answerTimes(7)).toEqual(await answerTimes(7))
    expect(await answerTimes(7)).not.toEqual(await answerTimes(8))
  })

  it('fails with the status and Retry-After it is set to, or with a TypeError', async () => {
    const { clock, server } = harness(() => () => Promise.reject(new Error('unused')), {
      outage: true,
      failure: 429,
      retryAfter: 2,
    })
    const res = await settle(clock, server.fetch('https://x.test/'))
    expect(res).toMatchObject({ value: { status: 429 } })
    expect((res as { value: Response }).value.headers.get('Retry-After')).toBe('2')
    server.settings.failure = 'network'
    const err = await settle(clock, server.fetch('https://x.test/'))
    expect((err as { error: unknown }).error).toBeInstanceOf(TypeError)
    expect(server.seen).toBe(2)
  })

  it('honours abort: rejects with the reason and leaves no timer', async () => {
    const { clock, server } = harness(() => () => Promise.reject(new Error('unused')), {})
    const controller = new AbortController()
    const res = server.fetch('https://x.test/', { signal: controller.signal })
    expect(clock.timers).toBe(1)
    const reason = new Error('stop')
    controller.abort(reason)
    await expect(res).rejects.toBe(reason)
    expect(clock.timers).toBe(0)
    await expect(server.fetch('https://x.test/', { signal: controller.signal })).rejects.toBe(
      reason,
    )
  })

  it('starts over on reset', () => {
    const clock = createManualClock()
    const server = createFlakyServer({ clock, seed: 3 })
    void server.fetch('https://x.test/')
    expect(server.seen).toBe(1)
    server.reset(9)
    expect([server.seen, server.seed]).toEqual([0, 9])
  })
})

describe('Retries', () => {
  it('stops after retries + 1 attempts on network errors and reports RetryError', async () => {
    const { clock, send, events, server } = harness(retries, { outage: true, failure: 'network' })
    const { error } = (await settle(clock, send())) as { error: unknown }
    expect(error).toBeInstanceOf(RetryError)
    expect((error as RetryError).cause).toBeInstanceOf(TypeError)
    expect(server.seen).toBe(4)
    expect(of(events, 'attempt')).toHaveLength(4)
    expect(of(events, 'wait').map((e) => e.attributes['promisepilot.wait.kind'])).toEqual([
      'backoff',
      'backoff',
      'backoff',
    ])
  })

  it('resolves with the last 503 after retries + 1 attempts', async () => {
    const { clock, send, server } = harness(retries, { outage: true })
    expect(await settle(clock, send())).toMatchObject({ value: { status: 503 } })
    expect(server.seen).toBe(4)
  })

  it('retries an attempt slower than the 2 s timeout', async () => {
    const { clock, send, events } = harness(retries, { slowShare: 1, slowLatency: 3000 })
    await settle(clock, send())
    expect(of(events, 'attempt')[0]?.attributes['promisepilot.outcome']).toBe('timeout')
  })

  it('sends a POST once', async () => {
    const { clock, send, server, requests } = harness(retries, { outage: true })
    expect(await settle(clock, send({ method: 'POST' }))).toMatchObject({ value: { status: 503 } })
    expect(server.seen).toBe(1)
    expect(requests[0]?.method).toBe('POST')
  })
})

describe('Retry-After', () => {
  it('waits exactly the header’s seconds before every retry', async () => {
    const { clock, send, events, server } = harness(retryAfter, {
      outage: true,
      failure: 429,
      retryAfter: 2,
    })
    expect(await settle(clock, send())).toMatchObject({ value: { status: 429 } })
    expect(server.seen).toBe(4)
    expect(of(events, 'wait').map((e) => e.attributes['promisepilot.duration_ms'])).toEqual([
      2000, 2000, 2000,
    ])
  })
})

describe('Hedging', () => {
  it('sends a second request after the delay and aborts the loser', async () => {
    const { clock, send, server, requests, events } = harness(hedging, {
      slowShare: 1,
      slowLatency: 1000,
    })
    const res = send()
    // The first request is slow; the hedge, sent after the initial 50 ms, is fast.
    server.settings.slowShare = 0
    await clock.advance(49)
    expect(server.seen).toBe(1)
    await clock.advance(1)
    expect(server.seen).toBe(2)
    await clock.runAll()
    expect((await res).status).toBe(200)
    expect(requests.map((r) => r.signal?.aborted)).toEqual([true, false])
    const finishes = of(events, 'finish').map((e) => e.attributes['promisepilot.outcome'])
    expect(finishes).toHaveLength(2)
    expect(finishes).toEqual(expect.arrayContaining(['aborted', 'success']))
    expect(clock.timers).toBe(0)
  })

  it('does not hedge a call faster than the delay', async () => {
    const { clock, send, server } = harness(hedging, {})
    // Fast answers take 40–120 ms: a hedge only when the first one is slower than 50 ms.
    const res = send()
    await clock.runAll()
    await res
    expect(server.seen).toBeGreaterThanOrEqual(1)
    expect(server.seen).toBeLessThanOrEqual(2)
  })
})

describe('Circuit breaker', () => {
  it('opens after the threshold, rejects with BreakerOpenError, lets one trial through', async () => {
    const { clock, send, server, states, events } = harness(breaker, { outage: true })
    for (let i = 0; i < 5; i++) {
      // oxlint-disable-next-line no-await-in-loop
      const { error } = (await settle(clock, send())) as { error: unknown }
      expect(error).toBeInstanceOf(Response)
    }
    expect(states).toEqual(['open'])
    const refused = (await settle(clock, send())) as { error: BreakerOpenError }
    expect(refused.error).toBeInstanceOf(BreakerOpenError)
    expect(refused.error.retryAfter).toBeGreaterThan(0)
    expect(refused.error.retryAfter).toBeLessThanOrEqual(5000)
    expect(server.seen).toBe(5)
    expect(of(events, 'finish').at(-1)?.attributes['promisepilot.outcome']).toBe('rejected')

    await clock.advance(5000)
    const trial = send().catch((error: unknown) => error)
    const other = send()
    await expect(other).rejects.toBeInstanceOf(BreakerOpenError)
    await clock.runAll()
    expect(await trial).toBeInstanceOf(Response)
    expect(server.seen).toBe(6)
    expect(states).toEqual(['open', 'half-open', 'open'])
    expect(of(events, 'start').map((e) => e.attributes['promisepilot.breaker.state'])).toContain(
      'half-open',
    )
  })

  it('closes again when the trial succeeds', async () => {
    const { clock, send, server, states } = harness(breaker, { outage: true })
    for (let i = 0; i < 5; i++) {
      // oxlint-disable-next-line no-await-in-loop
      await settle(clock, send())
    }
    server.settings.outage = false
    await clock.advance(5000)
    expect(await settle(clock, send())).toMatchObject({ value: { status: 200 } })
    expect(states).toEqual(['open', 'half-open', 'closed'])
  })
})

/** What the log of "Send 20 requests" shows, per scenario (seed 1, the tab's preset). */
const features = {
  retries: { waits: true, waits2s: false, breaker: false, hedgeAborted: false, retried: true },
  'retry-after': { waits: true, waits2s: true, breaker: false, hedgeAborted: false, retried: true },
  hedging: { waits: false, waits2s: false, breaker: false, hedgeAborted: true, retried: true },
  breaker: { waits: false, waits2s: false, breaker: true, hedgeAborted: false, retried: false },
}

describe('a run', () => {
  it.each(SCENARIOS)('$label: sends 20 requests and summarises them', async (scenario) => {
    const clock = createManualClock()
    const server = createFlakyServer({ clock, seed: 1, settings: presetSettings(scenario) })
    const run = createRun({ scenario, server, clock })
    const done = run.sendMany(20)
    await clock.runAll()
    await done
    const { summary, log } = run
    expect(summary.succeeded + summary.failed).toBe(20)
    expect(summary.pending).toBe(0)
    expect(summary.requests).toBe(server.seen)
    expect(log.filter((l) => l.kind === 'result')).toHaveLength(20)
    // Newest first.
    expect(log.every((l, i) => i === 0 || log[i - 1]!.at >= l.at)).toBe(true)
    expect(clock.timers).toBe(0)
    const has = (text: string) => log.some((l) => l.text.includes(text))
    const waits = log.filter((l) => l.kind === 'wait')
    expect({
      waits: waits.length > 0,
      waits2s: waits.length > 0 && waits.every((l) => l.text.endsWith('backoff 2000 ms')),
      breaker:
        has('breaker → open') && has('BreakerOpenError, retryAfter') && has('breaker → half-open'),
      hedgeAborted: has('aborted (AbortError)'),
      // Every attempt reaches the server, and more than one per call on average: retried or
      // hedged. The breaker refuses most calls without an attempt.
      retried: summary.attempts > 20 && server.seen === summary.attempts,
    }).toEqual(features[scenario.id])
  })

  it(`keeps at most ${LOG_CAP} lines`, async () => {
    const scenario = SCENARIOS[0]!
    const clock = createManualClock()
    const server = createFlakyServer({ clock, settings: presetSettings(scenario) })
    const run = createRun({ scenario, server, clock })
    const done = run.sendMany(80)
    await clock.runAll()
    await done
    expect(run.log).toHaveLength(LOG_CAP)
    expect(run.log[0]?.kind).toBe('result')
  })
})

/** `describeEvent` of an event of operation 3. */
const e = (type: PilotEvent['type'], attributes: PilotEvent['attributes'], error?: unknown) =>
  describeEvent({ type, id: 3, time: 0, attributes, ...(error !== undefined && { error }) })

describe('the log', () => {
  it('describes events and errors', () => {
    expect(e('start', { 'promisepilot.source': 'fetch' })).toBe('#3 fetch start')
    expect(
      e('start', { 'promisepilot.source': 'breaker', 'promisepilot.breaker.state': 'open' }),
    ).toBe('#3 breaker start, breaker open')
    expect(
      e('wait', {
        'promisepilot.source': 'fetch',
        'promisepilot.wait.kind': 'backoff',
        'promisepilot.duration_ms': 2000,
      }),
    ).toBe('#3 fetch wait backoff 2000 ms')
    expect(
      e('attempt', {
        'promisepilot.source': 'fetch',
        'promisepilot.attempt': 2,
        'promisepilot.outcome': 'error',
        'http.response.status_code': 503,
        'promisepilot.duration_ms': 87.4,
      }),
    ).toBe('#3 fetch attempt 2: HTTP 503 (error) after 87 ms')
    expect(
      e(
        'finish',
        {
          'promisepilot.source': 'fetch',
          'promisepilot.outcome': 'error',
          'promisepilot.attempts': 4,
        },
        new TypeError('Failed to fetch'),
      ),
    ).toBe('#3 fetch finish: error (TypeError), 4 attempt(s)')
    expect(
      e('finish', {
        'promisepilot.source': 'fetch',
        'promisepilot.outcome': 'success',
        'promisepilot.attempts': 1,
      }),
    ).toBe('#3 fetch finish: success, 1 attempt(s)')
    expect(describeError(new BreakerOpenError(1234.4))).toBe('BreakerOpenError, retryAfter 1234 ms')
    expect(describeError(new Response(null, { status: 503 }))).toBe('HTTP 503')
    expect(describeError('boom')).toBe('boom')
  })
})
