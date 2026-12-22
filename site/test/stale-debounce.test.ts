import { createManualClock } from 'promisepilot/testing'
import { describe, expect, it } from 'vitest'
import { createSearchApi, latency, lookup } from '../src/demos/stale-debounce/api'
import { debouncedSearch, latestSearch } from '../src/demos/stale-debounce/fixed'
import {
  createSide,
  isStale,
  type Kind,
  replay,
  REPLAY,
  REPLAY_END,
  type TimelineEvent,
} from '../src/demos/stale-debounce/model'

/** Runs the replay on one side, checking the stale badge every 10 ms. */
async function runReplay(kind: Kind, seed = 1) {
  const clock = createManualClock()
  const events: TimelineEvent[] = []
  const side = createSide(kind, { clock, seed, onEvent: (e) => events.push(e) })
  const staleAt: number[] = []
  replay(clock, (value) => side.type(value))
  for (let t = 0; t <= REPLAY_END; t += 10) {
    // Step by step on purpose: the badge is checked after every 10 ms.
    // oxlint-disable-next-line no-await-in-loop
    await clock.advance(10)
    if (isStale(side.state)) staleAt.push(clock.now())
  }
  return { clock, side, events, staleAt }
}

describe('the search API', () => {
  it('has a latency that is a pure function of the query and the seed', () => {
    expect(latency('pro', 1)).toBe(latency('pro', 1))
    expect(latency('pro', 7)).toBe(latency('pro', 7))
    expect(new Set([1, 2, 3, 4, 5].map((seed) => latency('pro', seed))).size).toBeGreaterThan(1)
    for (const seed of [1, 2, 42, 2 ** 31]) {
      expect(latency('pro', seed)).toBeGreaterThanOrEqual(1250)
      expect(latency('pro', seed)).toBeLessThan(1350)
      expect(latency('promise', seed)).toBeGreaterThanOrEqual(250)
      expect(latency('promise', seed)).toBeLessThan(350)
    }
  })

  it('answers after the latency and records sent and answered', async () => {
    const clock = createManualClock()
    const events: string[] = []
    const search = createSearchApi({
      clock,
      seed: 3,
      onEvent: (e) => events.push(`${e.at} #${e.request} ${e.kind} ${e.query}`),
    })
    const result = search('prom')
    await clock.advance(latency('prom', 3) - 1)
    expect(events).toEqual(['0 #1 sent prom'])
    await clock.advance(1)
    await expect(result).resolves.toEqual({ query: 'prom', items: lookup('prom') })
    expect(events).toEqual(['0 #1 sent prom', `${latency('prom', 3)} #1 answered prom`])
    expect(clock.timers).toBe(0)
  })

  it('rejects with the signal’s reason when aborted, and records it', async () => {
    const clock = createManualClock()
    const kinds: string[] = []
    const search = createSearchApi({ clock, onEvent: (e) => kinds.push(e.kind) })
    const controller = new AbortController()
    const result = search('p', controller.signal)
    const reason = new Error('superseded')
    controller.abort(reason)
    await expect(result).rejects.toBe(reason)
    await expect(search('p', controller.signal)).rejects.toBe(reason)
    expect(kinds).toEqual(['sent', 'aborted', 'aborted'])
    expect(clock.timers).toBe(0)
  })

  it('finds words by prefix', () => {
    expect(lookup('')).toEqual([])
    expect(lookup('promisep')).toEqual(['promisepilot'])
    expect(lookup('PRO').length).toBeLessThanOrEqual(8)
  })
})

describe('the replay', () => {
  it('types the word with a pause longer than the debounce after "pro"', () => {
    expect(REPLAY.map((r) => r.value).at(-1)).toBe('promise')
    const pause = REPLAY[3]!.at - REPLAY[2]!.at
    expect(pause).toBeGreaterThan(300)
  })

  it.each([1, 2, 3, 42, 1234])(
    'ends with a stale result on the timer-only side (seed %i)',
    async (seed) => {
      const { side, events, staleAt, clock } = await runReplay('naive', seed)
      expect(side.state).toMatchObject({ input: 'promise', shown: { query: 'pro' } })
      expect(isStale(side.state)).toBe(true)
      expect(staleAt.at(-1)).toBe(clock.now())
      // "promise" was rendered first, then the older "pro" overwrote it.
      const rendered = events.filter((e) => e.kind === 'rendered').map((e) => e.query)
      expect(rendered).toEqual(['promise', 'pro'])
      expect(events.some((e) => e.kind === 'aborted')).toBe(false)
      expect(clock.timers).toBe(0)
    },
  )

  it.each([
    ['debounceAsync', 1],
    ['debounceAsync', 42],
    ['latest', 1],
    ['latest', 42],
  ] as const)('never shows a stale result with %s (seed %i)', async (kind, seed) => {
    const { side, events, staleAt, clock } = await runReplay(kind, seed)
    expect(staleAt).toEqual([])
    expect(side.state).toMatchObject({ input: 'promise', shown: { query: 'promise' } })
    // The request for "pro" went out and was aborted when "promise" started.
    const pro = events.filter((e) => e.query === 'pro').map((e) => e.kind)
    expect(pro).toEqual(['sent', 'aborted'])
    expect(events.filter((e) => e.kind === 'answered').map((e) => e.query)).toEqual(['promise'])
    expect(clock.timers).toBe(0)
  })
})

describe('superseded requests', () => {
  it.each([
    ['debounceAsync', debouncedSearch],
    ['latest', latestSearch],
  ] as const)('are aborted with %s: their signals are aborted', async (_, make) => {
    const clock = createManualClock()
    const signals: AbortSignal[] = []
    const rendered: string[] = []
    const api = createSearchApi({ clock })
    const call = make({
      clock,
      render: (results) => rendered.push(results.query),
      search: (query, signal) => {
        if (signal) signals.push(signal)
        return api(query, signal)
      },
    })
    void call('pro')
    await clock.advance(300)
    void call('promise')
    await clock.advance(300)
    expect(signals.map((s) => s.aborted)).toEqual([true, false])
    await clock.runAll()
    expect(signals.map((s) => s.aborted)).toEqual([true, false])
    expect(rendered.at(-1)).toBe('promise')
    expect(rendered).not.toContain('pro')
  })
})
