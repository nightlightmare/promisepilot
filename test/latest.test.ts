import * as fc from 'fast-check'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { AbortError } from '../src/core/errors'
import { latest } from '../src/timing/latest'
import { createTestClock, flush, settle } from './helpers/clock'
import { recorder } from './helpers/deferred'

describe('latest', () => {
  it('runs every call at once with the arguments and a signal', async () => {
    const { fn, calls } = recorder<string>()
    const load = latest(fn as (id: string, signal: AbortSignal) => Promise<string>)
    const a = settle(load('a'))
    expect(calls[0]!.args).toEqual(['a'])
    calls[0]!.d.resolve('A')
    await flush()
    expect(a.value).toBe('A')
    const b = settle(load('b'))
    calls[1]!.d.resolve('B')
    await flush()
    expect(b.value).toBe('B')
  })

  it('a new call aborts the previous one, which rejects with AbortError at once', async () => {
    const { fn, calls } = recorder<string>()
    const load = latest(fn)
    const a = settle(load('a'))
    const b = settle(load('b'))
    await flush()
    expect(calls[0]!.signal.aborted).toBe(true)
    expect(calls[0]!.signal.reason).toBeInstanceOf(AbortError)
    expect(a.error).toBeInstanceOf(AbortError)
    // The stale result arrives later and is ignored.
    calls[0]!.d.resolve('A')
    await flush()
    expect(a.error).toBeInstanceOf(AbortError)
    expect(b.state).toBe('pending')
    calls[1]!.d.resolve('B')
    await flush()
    expect(b.value).toBe('B')
  })

  it("passes the current call's error through and ignores stale errors", async () => {
    const { fn, calls } = recorder<string>()
    const load = latest(fn)
    void load('a').catch(() => {})
    const b = settle(load('b'))
    calls[0]!.d.reject(new Error('stale'))
    const boom = new Error('boom')
    calls[1]!.d.reject(boom)
    await flush()
    expect(b.error).toBe(boom)
    const sync = latest((): Promise<never> => {
      throw boom
    })
    await expect(sync()).rejects.toBe(boom)
  })

  it('cancel aborts the running call', async () => {
    const { fn, calls } = recorder<string>()
    const load = latest(fn)
    const a = settle(load('a'))
    load.cancel()
    await flush()
    expect(a.error).toBeInstanceOf(AbortError)
    expect(calls[0]!.signal.aborted).toBe(true)
    load.cancel()
    const b = settle(load('b'))
    calls[1]!.d.resolve('B')
    await flush()
    expect(b.value).toBe('B')
  })

  it('infers types', () => {
    const load = latest(async (id: number, _signal: AbortSignal) => String(id))
    expectTypeOf(load).parameters.toEqualTypeOf<[id: number]>()
    expectTypeOf(load).returns.toEqualTypeOf<Promise<string>>()
    expectTypeOf(load.cancel).toEqualTypeOf<() => void>()
    const noSignal = latest(async (id: number, full: boolean) => (full ? id : -id))
    expectTypeOf(noSignal).parameters.toEqualTypeOf<[id: number, full: boolean]>()
    expectTypeOf(noSignal).returns.toEqualTypeOf<Promise<number>>()
    const noArgs = latest(async () => 1)
    expectTypeOf(noArgs).parameters.toEqualTypeOf<[]>()
    // @ts-expect-error -- rest parameter without a signal parameter
    latest(async (...ids: number[]) => ids)
  })

  it('property: the final value always belongs to the last call; stale results never resolve', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            gap: fc.integer({ min: 0, max: 20 }),
            duration: fc.integer({ min: 0, max: 40 }),
          }),
          { minLength: 1, maxLength: 20 },
        ),
        fc.boolean(),
        async (plan, respectSignal) => {
          const clock = createTestClock()
          const durations = plan.map((p) => p.duration)
          const load = latest(
            (i: number, signal: AbortSignal) =>
              new Promise<number>((resolve, reject) => {
                clock.setTimeout(() => resolve(i), durations[i]!)
                if (respectSignal) signal.addEventListener('abort', () => reject(signal.reason))
              }),
          )
          const calledAt: number[] = []
          const settledAt: number[] = []
          const results = plan.map(() => settle(Promise.resolve(0)))
          for (const [i, p] of plan.entries()) {
            calledAt.push(clock.now())
            results[i] = settle(
              load(i).finally(() => {
                settledAt[i] = clock.now()
              }),
            )
            // oxlint-disable-next-line no-await-in-loop -- calls are spaced in time
            await clock.advance(p.gap)
          }
          await clock.advance(100)
          const last = plan.length - 1
          expect(results[last]!.value).toBe(last)
          // A call resolves only with its own value and only if no newer call was made before;
          // every other call rejects with AbortError.
          const ok = results.every((r, i) =>
            r.state === 'fulfilled'
              ? r.value === i && (i === last || settledAt[i]! <= calledAt[i + 1]!)
              : r.error instanceof AbortError,
          )
          expect(ok).toBe(true)
        },
      ),
      { numRuns: 100 },
    )
  }, 30_000)
})
