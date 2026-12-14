import * as fc from 'fast-check'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { AbortError } from '../src/core/errors'
import type { DebouncedFn } from '../src/timing/debounce'
import { throttleAsync } from '../src/timing/throttle'
import { createTestClock, flush, settle } from './helpers/clock'
import { recorder } from './helpers/deferred'

describe('throttleAsync', () => {
  it('runs the first call at once and the last call of the window at its end', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const t = throttleAsync(fn, 100, { clock })
    const a = settle(t(1))
    expect(calls.map((c) => c.args)).toEqual([[1]])
    calls[0]!.d.resolve(1)
    await clock.advance(10)
    const b = settle(t(2))
    await clock.advance(10)
    const c = settle(t(3))
    await clock.advance(79)
    expect(calls).toHaveLength(1)
    await clock.advance(1)
    expect(calls.map((x) => x.args)).toEqual([[1], [3]])
    calls[1]!.d.resolve(3)
    await flush()
    expect([a.value, b.value, c.value]).toEqual([1, 3, 3])
  })

  it('a call after a quiet window runs at once again', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const t = throttleAsync(fn, 100, { clock })
    void t(1)
    await clock.advance(100)
    expect(clock.timers).toBe(0)
    void t(2)
    expect(calls).toHaveLength(2)
  })

  it('leading: false delays the first call by `interval`', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const t = throttleAsync(fn, 100, { clock, leading: false })
    void t(1)
    await clock.advance(50)
    void t(2)
    await clock.advance(49)
    expect(calls).toHaveLength(0)
    await clock.advance(1)
    expect(calls.map((c) => c.args)).toEqual([[2]])
  })

  it('trailing: false drops calls inside the window; they share the leading result', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const t = throttleAsync(fn, 100, { clock, trailing: false })
    void t(1)
    const b = settle(t(2))
    await clock.advance(100)
    expect(calls).toHaveLength(1)
    calls[0]!.d.resolve(1)
    await flush()
    expect(b.value).toBe(1)
    void t(3)
    expect(calls).toHaveLength(2)
  })

  it('a running invocation superseded by the next one aborts; its callers get the newer result', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const t = throttleAsync(fn, 10, { clock })
    const a = settle(t(1))
    void t(2)
    await clock.advance(10)
    expect(calls[0]!.signal.aborted).toBe(true)
    calls[1]!.d.resolve(2)
    await flush()
    expect(a.value).toBe(2)
  })

  it('flush runs the waiting call at once and starts a new window', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const t = throttleAsync(fn, 100, { clock })
    void t(1)
    await clock.advance(30)
    void t(2)
    const f = settle(t.flush())
    expect(calls).toHaveLength(2)
    calls[1]!.d.resolve(2)
    await flush()
    expect(f.value).toBe(2)
    void t(3)
    await clock.advance(99)
    expect(calls).toHaveLength(2)
    await clock.advance(1)
    expect(calls).toHaveLength(3)
  })

  it('cancel rejects every caller with AbortError, aborts the running call and clears the window', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const t = throttleAsync(fn, 100, { clock })
    const a = settle(t(1))
    const b = settle(t(2))
    expect(t.pending).toBe(true)
    t.cancel()
    await flush()
    expect(a.error).toBeInstanceOf(AbortError)
    expect(b.error).toBeInstanceOf(AbortError)
    expect(calls[0]!.signal.aborted).toBe(true)
    expect(t.pending).toBe(false)
    expect(clock.timers).toBe(0)
    void t(3)
    expect(calls).toHaveLength(2)
  })

  it('throws RangeError for an invalid interval', () => {
    for (const bad of [-1, Number.NaN, Infinity]) {
      expect(() => throttleAsync(async (_s: AbortSignal) => 1, bad)).toThrow(RangeError)
    }
  })

  it('has the DebouncedFn type', () => {
    const t = throttleAsync(async (id: string, _signal: AbortSignal) => id.length, 1)
    expectTypeOf(t).toEqualTypeOf<DebouncedFn<[id: string], number>>()
    const noSignal = throttleAsync(async (id: string) => id.length, 1)
    expectTypeOf(noSignal).toEqualTypeOf<DebouncedFn<[id: string], number>>()
    const noArgs = throttleAsync(async () => 'x', 1)
    expectTypeOf(noArgs).toEqualTypeOf<DebouncedFn<[], string>>()
    // @ts-expect-error -- optional parameter without a signal parameter
    throttleAsync(async (id?: string) => id, 1)
  })

  it('property: starts are at least `interval` apart and every caller settles', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 30 }),
        fc.boolean(),
        fc.boolean(),
        fc.array(fc.integer({ min: 0, max: 40 }), { minLength: 1, maxLength: 30 }),
        fc.integer({ min: 0, max: 50 }),
        async (interval, leading, trailing, gaps, duration) => {
          const clock = createTestClock()
          const starts: number[] = []
          const t = throttleAsync(
            (n: number, signal: AbortSignal) => {
              starts.push(clock.now())
              return new Promise<number>((resolve, reject) => {
                const id = clock.setTimeout(() => resolve(n), duration)
                signal.addEventListener('abort', () => {
                  clock.clearTimeout(id)
                  reject(signal.reason)
                })
              })
            },
            interval,
            { clock, leading, trailing },
          )
          const results = []
          for (const gap of gaps) {
            results.push(settle(t(gap)))
            // oxlint-disable-next-line no-await-in-loop -- calls are spaced in time
            await clock.advance(gap)
          }
          await clock.advance(2 * interval + duration + 1)
          for (let i = 1; i < starts.length; i++) {
            expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(interval)
          }
          expect(results.every((r) => r.state !== 'pending')).toBe(true)
          // The last caller gets a result whenever the function runs at all.
          expect(results.at(-1)!.state).toBe(leading || trailing ? 'fulfilled' : 'rejected')
          expect(t.pending).toBe(false)
          expect(clock.timers).toBe(0)
        },
      ),
      { numRuns: 100 },
    )
  }, 30_000)
})
