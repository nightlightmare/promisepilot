import * as fc from 'fast-check'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { Clock } from '../src/core/clock'
import { sleep } from '../src/core/sleep'
import { createLimiter } from '../src/limiter/limiter'
import { retry } from '../src/retry/retry'
import { createManualClock, type ManualClock } from '../src/testing/index'
import { debounceAsync } from '../src/timing/debounce'
import { settle } from './helpers/clock'

describe('createManualClock', () => {
  it('starts at 0 or at `now` and implements Clock', () => {
    const clock = createManualClock()
    expect(clock.now()).toBe(0)
    expect(createManualClock({ now: 1_000 }).now()).toBe(1_000)
    expectTypeOf(clock).toExtend<Clock>()
    expectTypeOf(clock.advance).returns.toEqualTypeOf<Promise<void>>()
    expectTypeOf<ManualClock['timers']>().toBeNumber()
  })

  it('fires due timers in time order, ties in scheduling order, with `now` at their due time', async () => {
    const clock = createManualClock()
    const log: string[] = []
    const at = (name: string, ms: number) =>
      clock.setTimeout(() => log.push(`${name}@${clock.now()}`), ms)
    at('c', 30)
    at('a', 10)
    at('b', 10)
    at('d', 31)
    expect(clock.timers).toBe(4)
    await clock.advance(30)
    expect(log).toEqual(['a@10', 'b@10', 'c@30'])
    expect(clock.now()).toBe(30)
    expect(clock.timers).toBe(1)
    await clock.advance(1)
    expect(log.at(-1)).toBe('d@31')
    expect(clock.timers).toBe(0)
  })

  it('does not fire timers before they are due, and moves time even without timers', async () => {
    const clock = createManualClock()
    let fired = false
    clock.setTimeout(() => (fired = true), 100)
    await clock.advance(99)
    expect(fired).toBe(false)
    expect(clock.now()).toBe(99)
    await clock.advance(1)
    expect(fired).toBe(true)
    await clock.advance(50)
    expect(clock.now()).toBe(150)
  })

  it('treats negative and NaN delays as 0, like the global setTimeout', async () => {
    const clock = createManualClock({ now: 5 })
    let n = 0
    clock.setTimeout(() => n++, -10)
    clock.setTimeout(() => n++, Number.NaN)
    await clock.advance(0)
    expect(n).toBe(2)
    expect(clock.now()).toBe(5)
  })

  it('clearTimeout cancels a timer; unknown handles are ignored', async () => {
    const clock = createManualClock()
    let fired = false
    const id = clock.setTimeout(() => (fired = true), 10)
    clock.clearTimeout(id)
    clock.clearTimeout(undefined)
    clock.clearTimeout('nope')
    expect(clock.timers).toBe(0)
    await clock.advance(10)
    expect(fired).toBe(false)
  })

  it('fires timers scheduled while advancing if they are due within the same advance', async () => {
    const clock = createManualClock()
    const log: number[] = []
    clock.setTimeout(() => {
      log.push(clock.now())
      clock.setTimeout(() => log.push(clock.now()), 5)
      clock.setTimeout(() => log.push(clock.now()), 50)
    }, 10)
    await clock.advance(20)
    expect(log).toEqual([10, 15])
    expect(clock.timers).toBe(1)
  })

  it('lets promise callbacks run between timers, so chained waits resolve in one advance', async () => {
    const clock = createManualClock()
    const log: number[] = []
    const chain = (async () => {
      await sleep(100, { clock })
      log.push(clock.now())
      await Promise.resolve()
      await sleep(100, { clock })
      log.push(clock.now())
    })()
    await clock.advance(250)
    await chain
    expect(log).toEqual([100, 200])
    expect(clock.now()).toBe(250)
  })

  it('falls back to setTimeout to yield where setImmediate is missing (browsers)', async () => {
    const g = globalThis as { setImmediate?: unknown }
    const saved = g.setImmediate
    g.setImmediate = undefined
    try {
      const clock = createManualClock()
      const done = sleep(10, { clock }).then(() => sleep(10, { clock }))
      await clock.advance(20)
      await expect(done).resolves.toBeUndefined()
    } finally {
      g.setImmediate = saved
    }
  })

  it('rejects advance() with RangeError for an invalid duration', async () => {
    const clock = createManualClock()
    for (const bad of [-1, Number.NaN, Infinity]) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time
      await expect(clock.advance(bad)).rejects.toThrow(RangeError)
    }
    expect(clock.now()).toBe(0)
  })

  it('rejects advance() with the error a timer throws, leaving later timers scheduled', async () => {
    const clock = createManualClock()
    const boom = new Error('boom')
    let later = false
    clock.setTimeout(() => {
      throw boom
    }, 10)
    clock.setTimeout(() => (later = true), 20)
    await expect(clock.advance(30)).rejects.toBe(boom)
    expect(clock.now()).toBe(10)
    expect(later).toBe(false)
    await clock.advance(10)
    expect(later).toBe(true)
  })

  it('runAll() fires every timer, including ones scheduled meanwhile, and stops at the last', async () => {
    const clock = createManualClock()
    const log: number[] = []
    void sleep(1_000, { clock }).then(() => {
      log.push(clock.now())
      return sleep(500, { clock }).then(() => log.push(clock.now()))
    })
    clock.setTimeout(() => log.push(clock.now()), 10)
    await clock.runAll()
    expect(log).toEqual([10, 1_000, 1_500])
    expect(clock.now()).toBe(1_500)
    expect(clock.timers).toBe(0)
    await clock.runAll()
    expect(clock.now()).toBe(1_500)
  })

  it('runAll() throws instead of looping forever on timers that keep rescheduling', async () => {
    const clock = createManualClock()
    const tick = () => {
      clock.setTimeout(tick, 1)
    }
    tick()
    await expect(clock.runAll()).rejects.toThrow(/10000 timers/)
    expect(clock.now()).toBe(10_000)
  })
})

describe('createManualClock with promisepilot', () => {
  it('drives the limiter rate window', async () => {
    const clock = createManualClock()
    const limiter = createLimiter({ rate: { limit: 1, interval: 1_000 }, clock })
    const starts: number[] = []
    const runs = [1, 2, 3].map(() => limiter.run(async () => starts.push(clock.now())))
    await clock.advance(0)
    expect(starts).toEqual([0])
    await clock.advance(1_000)
    expect(starts).toEqual([0, 1_000])
    await clock.advance(1_000)
    await Promise.all(runs)
    expect(starts).toEqual([0, 1_000, 2_000])
  })

  it('drives retry backoff', async () => {
    const clock = createManualClock()
    const at: number[] = []
    const run = settle(
      retry(
        async () => {
          at.push(clock.now())
          if (at.length < 3) throw new Error('flaky')
          return 'ok'
        },
        { clock, jitter: 'none', minDelay: 100 },
      ),
    )
    await clock.runAll()
    expect(run.value).toBe('ok')
    expect(at).toEqual([0, 100, 300])
  })

  it('drives debounceAsync', async () => {
    const clock = createManualClock()
    const search = debounceAsync(async (q: string) => q.toUpperCase(), 300, { clock })
    const a = settle(search('a'))
    await clock.advance(200)
    const b = settle(search('ab'))
    await clock.advance(299)
    expect(b.state).toBe('pending')
    await clock.advance(1)
    expect([a.value, b.value]).toEqual(['AB', 'AB'])
  })

  it('property: timers fire in (due time, scheduling order) order, each exactly once', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ ms: fc.integer({ min: 0, max: 100 }), clear: fc.boolean() }), {
          maxLength: 30,
        }),
        fc.array(fc.integer({ min: 0, max: 40 }), { minLength: 1, maxLength: 5 }),
        async (timers, steps) => {
          const clock = createManualClock()
          const fired: number[] = []
          const ids = timers.map((t, i) => clock.setTimeout(() => fired.push(i), t.ms))
          timers.forEach((t, i) => t.clear && clock.clearTimeout(ids[i]))
          for (const step of steps) {
            // oxlint-disable-next-line no-await-in-loop -- steps run in order
            await clock.advance(step)
          }
          const total = steps.reduce((a, b) => a + b, 0)
          const due = timers.map((t, i) => ({ ...t, i })).filter((t) => !t.clear && t.ms <= total)
          // oxlint-disable-next-line unicorn/no-array-sort -- sorts a fresh array; toSorted is ES2023
          const expected = due.sort((x, y) => x.ms - y.ms || x.i - y.i).map((t) => t.i)
          expect(fired).toEqual(expected)
          expect(clock.now()).toBe(total)
          expect(clock.timers).toBe(timers.filter((t) => !t.clear && t.ms > total).length)
        },
      ),
      { numRuns: 100 },
    )
  })
})
