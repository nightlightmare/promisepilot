import * as fc from 'fast-check'
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import type { Clock } from '../src/core/clock'
import { TimeoutError } from '../src/core/errors'
import {
  AbortError,
  hedge,
  hedged,
  type HedgeOptions,
  type PercentileDelay,
} from '../src/hedge/index'
import * as root from '../src/index'
import { createTestClock, flush, settle, type TestClock } from './helpers/clock'
import { recorder } from './helpers/deferred'

afterEach(() => {
  vi.restoreAllMocks()
})

/** `fn` for `hedge`: records every attempt and lets the test settle it. */
const attempts = <T = string>() => {
  const { fn, calls } = recorder<T>()
  return { fn: fn as (signal: AbortSignal) => Promise<T>, calls }
}

interface Plan {
  /** Duration of the attempt in ms. */
  d: number
  ok: boolean
}

/**
 * `fn` for `hedge` whose attempt `i` settles after `plan[i].d` ms on `clock`: with `v<i>` when
 * `ok`, else with `Error('e<i>')`. An abort clears its timer and rejects with the signal's reason.
 */
function planned(clock: Clock, plan: Plan[]) {
  const log: { at: number; signal: AbortSignal }[] = []
  const fn = (signal: AbortSignal) => {
    const i = log.length
    const { d, ok } = plan[i]!
    log.push({ at: clock.now(), signal })
    return new Promise<string>((resolve, reject) => {
      const t = clock.setTimeout(() => (ok ? resolve(`v${i}`) : reject(new Error(`e${i}`))), d)
      signal.addEventListener('abort', () => {
        clock.clearTimeout(t)
        reject(signal.reason)
      })
    })
  }
  return { fn, log }
}

describe('hedge: racing', () => {
  it('resolves with a primary that settles before the delay, without starting a hedge', async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    const r = settle(hedge(fn, { delay: 10, clock }))
    expect(calls).toHaveLength(1)
    await clock.advance(9)
    calls[0]!.d.resolve('A')
    await flush()
    expect(r.value).toBe('A')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.signal.aborted).toBe(false)
    expect(clock.timers).toBe(0)
  })

  it('starts a hedge after delay; the hedge wins and the primary is aborted', async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    const r = settle(hedge(fn, { delay: 10, clock }))
    await clock.advance(9)
    expect(calls).toHaveLength(1)
    await clock.advance(1)
    expect(calls).toHaveLength(2)
    expect(calls[1]!.signal).not.toBe(calls[0]!.signal)
    calls[1]!.d.resolve('B')
    await flush()
    expect(r.value).toBe('B')
    expect(calls[0]!.signal.aborted).toBe(true)
    expect(calls[0]!.signal.reason).toBeInstanceOf(AbortError)
    expect(calls[1]!.signal.aborted).toBe(false)
    expect(clock.timers).toBe(0)
  })

  it('the primary still wins after a hedge started; the hedge is aborted', async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    const r = settle(hedge(fn, { delay: 10, clock }))
    await clock.advance(10)
    calls[0]!.d.resolve('A')
    await flush()
    expect(r.value).toBe('A')
    expect(calls[0]!.signal.aborted).toBe(false)
    expect(calls[1]!.signal.aborted).toBe(true)
  })

  it('starts up to maxHedges hedges, each after another delay', async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    const r = settle(hedge(fn, { delay: 10, maxHedges: 3, clock }))
    const starts: number[] = []
    for (let t = 0; t <= 60; t++) {
      if (calls.length > starts.length) starts.push(clock.now())
      // oxlint-disable-next-line no-await-in-loop -- one ms at a time
      await clock.advance(1)
    }
    expect(starts).toEqual([0, 10, 20, 30])
    expect(clock.timers).toBe(0)
    calls[2]!.d.resolve('C')
    await flush()
    expect(r.value).toBe('C')
    expect(calls.map((c) => c.signal.aborted)).toEqual([true, true, false, true])
  })

  it('maxHedges defaults to 1', async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    settle(hedge(fn, { delay: 5, clock }))
    await clock.advance(100)
    expect(calls).toHaveLength(2)
    expect(clock.timers).toBe(0)
  })

  it('maxHedges 0 never hedges and sets no timer', async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    const r = settle(hedge(fn, { delay: 5, maxHedges: 0, clock }))
    expect(clock.timers).toBe(0)
    await clock.advance(100)
    expect(calls).toHaveLength(1)
    calls[0]!.d.resolve('A')
    await flush()
    expect(r.value).toBe('A')
  })

  it('delay 0 starts the hedges on the next timer tick, not synchronously', async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    settle(hedge(fn, { delay: 0, maxHedges: 2, clock }))
    expect(calls).toHaveLength(1)
    await clock.advance(0)
    expect(calls).toHaveLength(3)
  })

  it('works with the real clock by default', async () => {
    let n = 0
    const value = await hedge(
      (signal) =>
        new Promise<number>((resolve) => {
          const i = n++
          const t = setTimeout(() => resolve(i), i ? 1 : 1000)
          signal.addEventListener('abort', () => clearTimeout(t))
        }),
      { delay: 5 },
    )
    expect(value).toBe(1)
  })
})

describe('hedge: failures', () => {
  it('a failed primary does not stop a hedge in flight', async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    const r = settle(hedge(fn, { delay: 10, clock }))
    await clock.advance(10)
    calls[0]!.d.reject(new Error('primary'))
    await flush()
    expect(r.state).toBe('pending')
    calls[1]!.d.resolve('B')
    await flush()
    expect(r.value).toBe('B')
  })

  it('a failed hedge does not stop the primary', async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    const r = settle(hedge(fn, { delay: 10, clock }))
    await clock.advance(10)
    calls[1]!.d.reject(new Error('hedge'))
    await flush()
    expect(r.state).toBe('pending')
    calls[0]!.d.resolve('A')
    await flush()
    expect(r.value).toBe('A')
  })

  it("when every attempt fails, rejects with the primary's error even if it failed first", async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    const r = settle(hedge(fn, { delay: 10, clock }))
    await clock.advance(10)
    const primary = new Error('primary')
    calls[0]!.d.reject(primary)
    await flush()
    calls[1]!.d.reject(new Error('hedge'))
    await flush()
    expect(r.error).toBe(primary)
  })

  it("when every attempt fails, rejects with the primary's error even if it failed last", async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    const r = settle(hedge(fn, { delay: 10, clock }))
    await clock.advance(10)
    calls[1]!.d.reject(new Error('hedge'))
    await flush()
    const primary = new Error('primary')
    calls[0]!.d.reject(primary)
    await flush()
    expect(r.error).toBe(primary)
  })

  it('a primary failing before the delay rejects at once: no hedge, no timer left', async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    const r = settle(hedge(fn, { delay: 10, maxHedges: 3, clock }))
    const primary = new Error('primary')
    calls[0]!.d.reject(primary)
    await flush()
    expect(r.error).toBe(primary)
    expect(clock.timers).toBe(0)
    await clock.advance(100)
    expect(calls).toHaveLength(1)
  })

  it('rejects once every started attempt has failed; later hedges are not started', async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    const r = settle(hedge(fn, { delay: 10, maxHedges: 2, clock }))
    await clock.advance(10)
    const primary = new Error('primary')
    calls[0]!.d.reject(primary)
    calls[1]!.d.reject(new Error('hedge'))
    await flush()
    expect(r.error).toBe(primary)
    expect(clock.timers).toBe(0)
    await clock.advance(100)
    expect(calls).toHaveLength(2)
  })

  it('keeps hedging while an attempt is in flight after the primary failed', async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    const r = settle(hedge(fn, { delay: 10, maxHedges: 2, clock }))
    await clock.advance(10)
    calls[0]!.d.reject(new Error('primary'))
    await clock.advance(10)
    expect(calls).toHaveLength(3)
    calls[2]!.d.resolve('C')
    await flush()
    expect(r.value).toBe('C')
    expect(calls[1]!.signal.aborted).toBe(true)
    expect(calls[0]!.signal.aborted).toBe(false) // it had settled already
  })

  it('a synchronous throw counts as a failed attempt', async () => {
    const clock = createTestClock()
    let n = 0
    const r = settle(
      hedge(
        () => {
          if (!n++) throw new Error('sync')
          return Promise.resolve('B')
        },
        { delay: 10, clock },
      ),
    )
    await flush()
    expect((r.error as Error).message).toBe('sync')
    expect(n).toBe(1)

    n = 0
    const later = settle(
      hedge(
        () => {
          if (n++) throw new Error('sync hedge')
          return new Promise<string>(() => {})
        },
        { delay: 10, clock },
      ),
    )
    await clock.advance(10)
    expect(later.state).toBe('pending')
  })

  it('ignores the results of attempts after the race is decided', async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    const r = settle(hedge(fn, { delay: 10, maxHedges: 2, clock }))
    await clock.advance(20)
    calls[1]!.d.resolve('B')
    await flush()
    calls[0]!.d.resolve('A')
    calls[2]!.d.reject(new Error('late'))
    await flush()
    expect(r.value).toBe('B')
  })
})

describe('hedge: cancellation', () => {
  it('an already aborted signal rejects without calling fn, adding a listener or a timer', async () => {
    const clock = createTestClock()
    const fn = vi.fn<() => Promise<string>>(async () => 'x')
    const signal = AbortSignal.abort('why')
    const add = vi.spyOn(signal, 'addEventListener')
    const r = settle(hedge(fn, { delay: 10, signal, clock }))
    await flush()
    expect(r.error).toBeInstanceOf(AbortError)
    expect((r.error as AbortError).cause).toBe('why')
    expect(fn).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
    expect(clock.timers).toBe(0)
  })

  it('passes our TimeoutError reason through as is', async () => {
    const reason = new TimeoutError()
    const r = settle(hedge(async () => 1, { delay: 1, signal: AbortSignal.abort(reason) }))
    await flush()
    expect(r.error).toBe(reason)
  })

  it('an abort while waiting rejects at once, aborts the primary and clears the timer', async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    const c = new AbortController()
    const add = vi.spyOn(c.signal, 'addEventListener')
    const remove = vi.spyOn(c.signal, 'removeEventListener')
    const r = settle(hedge(fn, { delay: 10, signal: c.signal, clock }))
    await clock.advance(5)
    c.abort('stop')
    await flush()
    expect(r.error).toBeInstanceOf(AbortError)
    expect(calls[0]!.signal.reason).toBe(r.error)
    expect(clock.timers).toBe(0)
    expect(add).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith('abort', add.mock.calls[0]![1])
    await clock.advance(100)
    expect(calls).toHaveLength(1)
  })

  it('an abort with hedges in flight aborts every attempt still running', async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    const c = new AbortController()
    const r = settle(hedge(fn, { delay: 10, maxHedges: 3, signal: c.signal, clock }))
    await clock.advance(20)
    calls[1]!.d.reject(new Error('hedge 1'))
    await flush()
    c.abort()
    await flush()
    expect(r.error).toBeInstanceOf(AbortError)
    expect(calls.map((x) => x.signal.aborted)).toEqual([true, false, true])
    expect(clock.timers).toBe(0)
  })

  it("an abort after the call settled touches nothing (the winner's signal stays live)", async () => {
    const clock = createTestClock()
    const { fn, calls } = attempts()
    const c = new AbortController()
    const add = vi.spyOn(c.signal, 'addEventListener')
    const remove = vi.spyOn(c.signal, 'removeEventListener')
    const r = settle(hedge(fn, { delay: 10, signal: c.signal, clock }))
    calls[0]!.d.resolve('A')
    await flush()
    c.abort()
    expect(r.value).toBe('A')
    expect(calls[0]!.signal.aborted).toBe(false)
    expect(add).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledTimes(1)
  })

  it('removes its listener when every attempt failed', async () => {
    const c = new AbortController()
    const remove = vi.spyOn(c.signal, 'removeEventListener')
    await expect(
      hedge(() => Promise.reject(new Error('x')), { delay: 1, signal: c.signal }),
    ).rejects.toThrow('x')
    expect(remove).toHaveBeenCalledTimes(1)
  })

  it('removes every abort listener it added (10 000 calls on one long-lived signal)', async () => {
    const clock = createTestClock()
    const c = new AbortController()
    const add = vi.spyOn(c.signal, 'addEventListener')
    const remove = vi.spyOn(c.signal, 'removeEventListener')
    let n = 0
    for (let i = 0; i < 100; i++) {
      const all = Array.from({ length: 100 }, () =>
        hedge(
          (signal) =>
            new Promise<number>((resolve, reject) => {
              const k = n++
              const t = clock.setTimeout(() => (k % 3 ? resolve(k) : reject(new Error('x'))), k % 7)
              signal.addEventListener('abort', () => clock.clearTimeout(t))
            }),
          { delay: 2, maxHedges: 2, signal: c.signal, clock },
        ).catch(() => {}),
      )
      // oxlint-disable-next-line no-await-in-loop -- one round at a time
      await clock.runAll()
      // oxlint-disable-next-line no-await-in-loop -- one round at a time
      await Promise.all(all)
    }
    expect(add).toHaveBeenCalledTimes(10_000)
    expect(remove).toHaveBeenCalledTimes(10_000)
    expect(clock.timers).toBe(0)
    // Counts listeners, not time, so a loaded machine must not fail it.
  }, 30_000)
})

describe('hedge: validation', () => {
  it.each([-1, Number.NaN, Infinity])('rejects delay %s', async (delay) => {
    await expect(hedge(async () => 1, { delay })).rejects.toThrow(new RangeError('Invalid delay'))
  })

  it.each([-1, 1.5, Number.NaN, Infinity])('rejects maxHedges %s', async (maxHedges) => {
    await expect(hedge(async () => 1, { delay: 1, maxHedges })).rejects.toThrow(
      new RangeError('Invalid maxHedges'),
    )
  })

  it.each([-1, 100.5, Number.NaN])('rejects percentile %s', async (percentile) => {
    await expect(hedge(async () => 1, { delay: { percentile, initial: 1 } })).rejects.toThrow(
      new RangeError('Invalid percentile'),
    )
  })

  it.each([0, 1.5, Number.NaN, Infinity])('rejects window %s', async (window) => {
    await expect(
      hedge(async () => 1, { delay: { percentile: 50, window, initial: 1 } }),
    ).rejects.toThrow(new RangeError('Invalid window'))
  })

  it.each([-1, Number.NaN, Infinity])('rejects initial %s', async (initial) => {
    await expect(hedge(async () => 1, { delay: { percentile: 50, initial } })).rejects.toThrow(
      new RangeError('Invalid initial'),
    )
  })

  it('does not call fn when the options are invalid', async () => {
    const fn = vi.fn<() => Promise<number>>(async () => 1)
    await expect(hedge(fn, { delay: -1 })).rejects.toThrow(RangeError)
    expect(fn).not.toHaveBeenCalled()
  })

  it('hedged() throws at creation', () => {
    expect(() => hedged(async () => 1, { delay: -1 })).toThrow(new RangeError('Invalid delay'))
    expect(() => hedged(async () => 1, { delay: 1, maxHedges: -1 })).toThrow(
      new RangeError('Invalid maxHedges'),
    )
    expect(() => hedged(async () => 1, { delay: { percentile: 101, initial: 1 } })).toThrow(
      new RangeError('Invalid percentile'),
    )
  })

  it('accepts the edges: delay 0, percentile 0 and 100, window 1', async () => {
    await expect(hedge(async () => 1, { delay: 0, maxHedges: 0 })).resolves.toBe(1)
    await expect(
      hedge(async () => 1, { delay: { percentile: 0, window: 1, initial: 0 } }),
    ).resolves.toBe(1)
    await expect(hedge(async () => 1, { delay: { percentile: 100, initial: 0 } })).resolves.toBe(1)
  })
})

describe('hedge: percentile delay', () => {
  it('hedge() keeps no history, so a percentile delay always uses initial', async () => {
    const clock = createTestClock()
    for (let i = 0; i < 30; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one call at a time
      await hedge(async () => 1, { delay: { percentile: 50, window: 5, initial: 7 }, clock })
    }
    const { fn, calls } = attempts()
    settle(hedge(fn, { delay: { percentile: 50, window: 5, initial: 7 }, clock }))
    await clock.advance(6)
    expect(calls).toHaveLength(1)
    await clock.advance(1)
    expect(calls).toHaveLength(2)
  })
})

/** Calls `fn` once and settles its attempt `w` after `ms`; the others never settle. */
async function sample(
  clock: TestClock,
  call: () => Promise<unknown>,
  calls: { d: { resolve(v: string): void } }[],
  w: number,
  ms: number,
  delay: number,
) {
  const before = calls.length
  const r = settle(call())
  // Start attempt `w` (after `w` delays), then let it take `ms`.
  await clock.advance(w * delay + ms)
  calls[before + w]!.d.resolve('ok')
  await flush()
  expect(r.state).toBe('fulfilled')
}

/** Time from a call to its first hedge, probed 1 ms at a time (the primary never settles). */
async function firstHedgeAfter(clock: TestClock, call: () => Promise<unknown>, calls: unknown[]) {
  const before = calls.length
  settle(call())
  for (let t = 0; t < 1000; t++) {
    if (calls.length > before + 1) return t
    // oxlint-disable-next-line no-await-in-loop -- one ms at a time
    await clock.advance(1)
  }
  return Infinity
}

describe('hedged', () => {
  it('calls fn with the arguments and an attempt signal', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<string>()
    const get = hedged(fn as (id: string, n: number, signal: AbortSignal) => Promise<string>, {
      delay: 10,
      clock,
    })
    const r = settle(get('a', 1))
    await clock.advance(10)
    expect(calls.map((c) => c.args)).toEqual([
      ['a', 1],
      ['a', 1],
    ])
    expect(calls[0]!.signal).toBeInstanceOf(AbortSignal)
    calls[1]!.d.resolve('B')
    await flush()
    expect(r.value).toBe('B')
    expect(calls[0]!.signal.aborted).toBe(true)
  })

  it('a fixed delay applies to every call', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<string>()
    const get = hedged(fn, { delay: 4, clock })
    expect(await firstHedgeAfter(clock, get, calls)).toBe(4)
    expect(await firstHedgeAfter(clock, get, calls)).toBe(4)
  })

  it('uses initial until window / 5 latencies are recorded, then the percentile', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<string>()
    const get = hedged(fn, { delay: { percentile: 50, window: 10, initial: 100 }, clock })
    await sample(clock, get, calls, 0, 30, 100)
    expect(await firstHedgeAfter(clock, get, calls)).toBe(100)
    await sample(clock, get, calls, 0, 10, 100) // the probed call above is still pending
    // Two samples (window / 5): the median of [10, 30] by nearest rank is 10.
    expect(await firstHedgeAfter(clock, get, calls)).toBe(10)
  })

  it('window defaults to 100, so 20 samples are needed', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<string>()
    const get = hedged(fn, { delay: { percentile: 100, initial: 50 }, clock })
    for (let i = 0; i < 19; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one call at a time
      await sample(clock, get, calls, 0, 3, 50)
    }
    expect(await firstHedgeAfter(clock, get, calls)).toBe(50)
    await sample(clock, get, calls, 0, 5, 50)
    expect(await firstHedgeAfter(clock, get, calls)).toBe(5)
  })

  it('picks the percentile by nearest rank', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<string>()
    const window = 5
    const make = (percentile: number) =>
      hedged(fn, { delay: { percentile, window, initial: 1000 }, clock })
    const p = { 0: make(0), 20: make(20), 50: make(50), 90: make(90), 100: make(100) }
    for (const get of Object.values(p)) {
      for (const ms of [40, 10, 50, 20, 30]) {
        // oxlint-disable-next-line no-await-in-loop -- one call at a time
        await sample(clock, get, calls, 0, ms, 1000)
      }
    }
    const at = async (get: () => Promise<unknown>) => firstHedgeAfter(clock, get, calls)
    expect(await at(p[0])).toBe(10)
    expect(await at(p[20])).toBe(10)
    expect(await at(p[50])).toBe(30)
    expect(await at(p[90])).toBe(50)
    expect(await at(p[100])).toBe(50)
  })

  it("records the winner's latency from its own start, and only successes", async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<string>()
    const get = hedged(fn, { delay: { percentile: 100, window: 5, initial: 20 }, clock })
    // A hedge started at 20 that wins at 27 records 7, not 27.
    await sample(clock, get, calls, 1, 7, 20)
    // A failed call records nothing.
    const failed = settle(get())
    calls.at(-1)!.d.reject(new Error('x'))
    await flush()
    expect(failed.state).toBe('rejected')
    expect(await firstHedgeAfter(clock, get, calls)).toBe(7)
  })

  it('keeps the last window latencies (a ring buffer)', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<string>()
    const get = hedged(fn, { delay: { percentile: 100, window: 5, initial: 1000 }, clock })
    for (const ms of [90, 80, 1, 2, 3, 4, 5]) {
      // oxlint-disable-next-line no-await-in-loop -- one call at a time
      await sample(clock, get, calls, 0, ms, 1000)
    }
    // 90 and 80 have left the window: its maximum is 5.
    expect(await firstHedgeAfter(clock, get, calls)).toBe(5)
  })

  it('reads the delay again for every hedge of a call', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<string>()
    const get = hedged(fn, {
      delay: { percentile: 100, window: 5, initial: 10 },
      maxHedges: 2,
      clock,
    })
    settle(get()) // its primary never settles; its first hedge starts at 10
    await clock.advance(5)
    await sample(clock, get, calls, 0, 3, 10) // records 3 at 8
    // The slow call's second hedge is scheduled at 10 with the new delay: 10 + 3.
    await clock.advance(2)
    expect(calls).toHaveLength(3)
    await clock.advance(2)
    expect(calls).toHaveLength(3)
    await clock.advance(1)
    expect(calls).toHaveLength(4)
  })

  it('every hedged function keeps its own window', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<string>()
    const opts = { delay: { percentile: 50, window: 1, initial: 30 }, clock }
    const a = hedged(fn, opts)
    const b = hedged(fn, opts)
    await sample(clock, a, calls, 0, 2, 30)
    expect(await firstHedgeAfter(clock, a, calls)).toBe(2)
    expect(await firstHedgeAfter(clock, b, calls)).toBe(30)
  })
})

describe('hedge: types', () => {
  it('infers the result and arguments', () => {
    expectTypeOf(hedge(async () => 1, { delay: 1 })).toEqualTypeOf<Promise<number>>()
    expectTypeOf(hedge).parameter(0).toEqualTypeOf<(signal: AbortSignal) => Promise<unknown>>()
    expectTypeOf<HedgeOptions['delay']>().toEqualTypeOf<number | PercentileDelay>()
    expectTypeOf<PercentileDelay>().toEqualTypeOf<{
      percentile: number
      window?: number
      initial: number
    }>()

    const get = hedged(async (id: string, page: number, _signal: AbortSignal) => `${id}${page}`, {
      delay: 1,
    })
    expectTypeOf(get).parameters.toEqualTypeOf<[id: string, page: number]>()
    expectTypeOf(get).returns.toEqualTypeOf<Promise<string>>()
    const noSignal = hedged(async (id: number) => id, { delay: 1 })
    expectTypeOf(noSignal).parameters.toEqualTypeOf<[id: number]>()
    const noArgs = hedged(async () => 1, { delay: { percentile: 95, initial: 50 } })
    expectTypeOf(noArgs).parameters.toEqualTypeOf<[]>()
    // @ts-expect-error -- hedged takes no per-call signal option
    hedged(async () => 1, { delay: 1, signal: new AbortController().signal })
    // @ts-expect-error -- rest parameter without a signal parameter
    hedged(async (...ids: number[]) => ids, { delay: 1 })
    // @ts-expect-error -- delay is required
    void hedge(async () => 1, {}).catch(() => {})
  })

  it('is re-exported from the root entry', () => {
    expect(root.hedge).toBe(hedge)
    expect(root.hedged).toBe(hedged)
    expect(AbortError).toBe(root.AbortError)
    expectTypeOf<root.HedgeOptions>().toEqualTypeOf<HedgeOptions>()
    expectTypeOf<root.PercentileDelay>().toEqualTypeOf<PercentileDelay>()
  })
})

/** What `hedge` must do with attempts that take `plan[i].d` ms, hedging every `delay` ms. */
function model(delay: number, maxHedges: number, plan: Plan[]) {
  const ended = new Set<number>()
  let started = 1
  for (;;) {
    const nextStart = started <= maxHedges ? started * delay : Infinity
    let next = -1
    for (let i = 0; i < started; i++) {
      if (ended.has(i)) continue
      const end = i * delay + plan[i]!.d
      if (next < 0 || end < next * delay + plan[next]!.d) next = i
    }
    const nextEnd = next < 0 ? Infinity : next * delay + plan[next]!.d
    if (nextStart < nextEnd) {
      started++
      continue
    }
    ended.add(next)
    if (plan[next]!.ok) return { started, winner: next, ended }
    if (ended.size == started) return { started, winner: -1, ended }
  }
}

describe('hedge: properties', () => {
  it('the earliest success wins, losers in flight are aborted, nothing is left behind', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 6 }),
        fc.array(
          fc.record({
            // Odd durations and even delays: an attempt never ends when another starts.
            d: fc.integer({ min: 0, max: 49 }).map((n) => 2 * n + 1),
            ok: fc.boolean(),
          }),
          { minLength: 1, maxLength: 5 },
        ),
        async (k, plan) => {
          const delay = 10 * k
          const maxHedges = plan.length - 1
          const clock = createTestClock()
          const { fn, log } = planned(clock, plan)
          const r = settle(hedge(fn, { delay, maxHedges, clock }))
          await clock.runAll()
          await flush()
          const want = model(delay, maxHedges, plan)
          expect(log.map((a) => a.at)).toEqual(
            Array.from({ length: want.started }, (_, i) => i * delay),
          )
          const outcome = r.state == 'fulfilled' ? r.value : (r.error as Error).message
          expect(outcome).toBe(want.winner >= 0 ? `v${want.winner}` : 'e0')
          // Exactly the attempts still in flight are aborted, with an AbortError.
          expect(log.map(({ signal }) => signal.aborted)).toEqual(
            log.map((_, i) => !want.ended.has(i)),
          )
          expect(
            log.every(({ signal }) => !signal.aborted || signal.reason instanceof AbortError),
          ).toBe(true)
          expect(clock.timers).toBe(0)
        },
      ),
    )
  })
})

interface NodeLikeProcess {
  on(event: 'unhandledRejection', fn: (reason: unknown) => void): void
  off(event: 'unhandledRejection', fn: (reason: unknown) => void): void
}

describe('hedge: reliability', () => {
  it('produces no unhandled rejections on any cancellation path', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    const proc = (globalThis as unknown as { process: NodeLikeProcess }).process
    proc.on('unhandledRejection', onUnhandled)
    try {
      const clock = createTestClock()
      const handled: Promise<unknown>[] = []
      const call = (p: Promise<unknown>) => handled.push(p.catch((e: unknown) => e))
      // Every attempt rejects on abort and, if still running, rejects again later.
      let n = 0
      const fn = (signal: AbortSignal) =>
        new Promise<string>((resolve, reject) => {
          const i = n++
          signal.addEventListener('abort', () => reject(signal.reason))
          clock.setTimeout(() => (i % 4 == 1 ? resolve('ok') : reject(new Error('late'))), 15)
        })
      const opts = { delay: 5, maxHedges: 2, clock }
      call(hedge(fn, { ...opts, signal: AbortSignal.abort() })) // aborted before the call
      const ctrls = Array.from({ length: 3 }, () => new AbortController())
      call(hedge(fn, { ...opts, signal: ctrls[0]!.signal })) // aborted before a hedge
      call(hedge(fn, { ...opts, signal: ctrls[1]!.signal })) // aborted with hedges in flight
      call(hedge(fn, { ...opts, signal: ctrls[2]!.signal })) // won, then aborted
      call(hedge(fn, opts)) // all fail
      call(hedge(fn, { ...opts, delay: -1 })) // invalid
      call(hedged(fn, opts)()) // losers reject after the win
      ctrls[0]!.abort()
      await clock.advance(10)
      ctrls[1]!.abort()
      await clock.advance(50)
      ctrls[2]!.abort()
      await Promise.all(handled)
      await new Promise((res) => setTimeout(res, 10))
      expect(unhandled).toEqual([])
    } finally {
      proc.off('unhandledRejection', onUnhandled)
    }
  })
})
